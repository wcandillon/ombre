// The runtime: what the CPU half of a compiled program calls. It knows nothing
// about the program. The compiler hands it one manifest per module: the WGSL of
// each pass, and the layouts to write what a pass captured and to read what it
// computed.

import { gpuOnly, type Grid, type Result } from "./language";
import { stride, type Kernel, type Layout, type Manifest } from "./layout";

let configured: GPUDevice | undefined;

/** Gives the runtime the device its passes run on. To call once, before any pass. */
export const configure = (options: { device: GPUDevice }) => {
  if (configured !== options.device) {
    spare.clear();
  }
  configured = options.device;
};

const gpu = (): GPUDevice => {
  if (!configured) {
    throw new Error("no device: call configure({ device }) before a pass runs");
  }
  return configured;
};

/** Counters a test can read. `buffers` counts the ones created, not the ones used again. */
export const stats = { modules: 0, dispatches: 0, buffers: 0 };

/** A pass that ran: which kernel of its module, and what it computed. */
export interface Traced {
  kernel: number;
  grid: Grid;
  /** Resolves with the error when the GPU refused the pass, with nothing otherwise. */
  failure: Promise<Error | undefined>;
}

/**
 * When `passes` is an array, every pass that runs is added to it. The
 * playground sets it before a frame, to report what the GPU refused in any of
 * its passes. Holding a grid keeps its buffer from going to a later pass.
 */
export const trace: { passes?: Traced[] } = {};

// --- Crossing: writing and reading values by their layout ---------------------

/** A closure, on the CPU: which function, and what it captured. Nothing to call. */
interface ClosureRecord {
  $closure: number;
  captures: Record<string, unknown>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const write = (
  view: DataView,
  at: number,
  layout: Layout,
  value: any,
): void => {
  switch (layout.t) {
    case "f32":
      view.setFloat32(at, value, true);
      return;
    case "u32":
      view.setUint32(at, value, true);
      return;
    case "i32":
      view.setInt32(at, value, true);
      return;
    case "vec2f":
      view.setFloat32(at, value.x, true);
      view.setFloat32(at + 4, value.y, true);
      return;
    case "vec3f":
      [value.x, value.y, value.z].forEach((c, i) =>
        view.setFloat32(at + 4 * i, c, true),
      );
      return;
    case "vec4f":
      [value.x, value.y, value.z, value.w].forEach((c, i) =>
        view.setFloat32(at + 4 * i, c, true),
      );
      return;
    case "struct":
      for (const field of layout.fields) {
        if (field.name !== "_pad") {
          write(view, at + field.offset, field.layout, value[field.name]);
        }
      }
      return;
    case "union": {
      const closure = value as ClosureRecord;
      const kind = layout.kinds.find(
        (candidate) => candidate.closure === closure?.$closure,
      );
      if (!kind) {
        throw new Error("expected a closure the compiler knows");
      }
      view.setUint32(at, kind.id, true);
      write(view, at + kind.offset, kind.layout, closure.captures);
      return;
    }
    case "array": {
      const step = stride(layout.element);
      for (let i = 0; i < layout.length; i++) {
        write(view, at + i * step, layout.element, value[i]);
      }
      return;
    }
    case "list": {
      const items = value as unknown[];
      const count = Math.min(items.length, layout.capacity);
      const step = stride(layout.element);
      view.setUint32(at, count, true);
      for (let i = 0; i < count; i++) {
        write(view, at + layout.items + i * step, layout.element, items[i]);
      }
      return;
    }
    case "view":
      throw new Error("a filtered list is made on the GPU");
  }
};

const read = (view: DataView, at: number, layout: Layout): unknown => {
  switch (layout.t) {
    case "f32":
      return view.getFloat32(at, true);
    case "u32":
      return view.getUint32(at, true);
    case "i32":
      return view.getInt32(at, true);
    case "vec2f":
      return { x: view.getFloat32(at, true), y: view.getFloat32(at + 4, true) };
    case "vec3f":
      return {
        x: view.getFloat32(at, true),
        y: view.getFloat32(at + 4, true),
        z: view.getFloat32(at + 8, true),
      };
    case "vec4f":
      return {
        x: view.getFloat32(at, true),
        y: view.getFloat32(at + 4, true),
        z: view.getFloat32(at + 8, true),
        w: view.getFloat32(at + 12, true),
      };
    case "struct":
      return Object.fromEntries(
        layout.fields
          .filter((field) => field.name !== "_pad")
          .map((field) => [
            field.name,
            read(view, at + field.offset, field.layout),
          ]),
      );
    case "union": {
      const kind = layout.kinds.find(
        (candidate) => candidate.id === view.getUint32(at, true),
      );
      if (!kind) {
        return null;
      }
      const captured = read(view, at + kind.offset, kind.layout);
      return kind.component
        ? { component: kind.component, props: captured }
        : { $closure: kind.closure, captures: captured };
    }
    case "array": {
      const step = stride(layout.element);
      return Array.from({ length: layout.length }, (_, i) =>
        read(view, at + i * step, layout.element),
      );
    }
    case "view": {
      const count = Math.min(view.getUint32(at, true), layout.capacity);
      return Array.from({ length: count }, (_, i) =>
        view.getUint32(at + 4 + 4 * i, true),
      );
    }
    case "list": {
      const count = Math.min(view.getUint32(at, true), layout.capacity);
      const step = stride(layout.element);
      return Array.from({ length: count }, (_, i) =>
        read(view, at + layout.items + i * step, layout.element),
      );
    }
  }
};

/** The bytes of `items`, one stride apart. */
const encode = (layout: Layout, items: unknown[]): ArrayBuffer => {
  const step = stride(layout);
  const data = new ArrayBuffer(step * items.length);
  const view = new DataView(data);
  items.forEach((item, i) => write(view, i * step, layout, item));
  return data;
};

// --- Buffers ------------------------------------------------------------------

// A pass binds three kinds of buffers, and each lives as long as it is read.
//
// - What only the pass itself reads (its `Values`, and the arrays no later
//   pass reads) lives in a buffer the pass keeps, written again at each run.
// - An array a later pass reads gets a buffer per run: a grid computed earlier
//   still holds indices into the one before.
// - So does a grid.
//
// The last two are held by the grids that can read them. When nothing refers
// to those grids any more, their buffers go to the next pass that needs one of
// that size.

const create = (device: GPUDevice, size: number, usage: number) => {
  stats.buffers++;
  return device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
};

const spare = new Map<number, GPUBuffer[]>();
const recycle = new FinalizationRegistry<GPUBuffer>((buffer) => {
  const sized = spare.get(buffer.size) ?? [];
  spare.set(buffer.size, sized);
  if (sized.length < 8) {
    sized.push(buffer);
  } else {
    buffer.destroy();
  }
});

/** A buffer of `size` bytes, to hold a grid or an array: a spare one, or a new one. */
const take = (device: GPUDevice, size: number) =>
  spare.get(size)?.pop() ??
  create(device, size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);

/** An array a later pass reads. Every grid that can point into it holds it. */
interface Shared {
  buffer: GPUBuffer;
}

const share = (device: GPUDevice, data: ArrayBuffer): Shared => {
  const shared = { buffer: take(device, data.byteLength) };
  device.queue.writeBuffer(shared.buffer, 0, data);
  recycle.register(shared, shared.buffer);
  return shared;
};

/** A pass of a module, and what it keeps from one run to the next. */
interface Pass {
  kernel: Kernel;
  pipeline?: GPUComputePipeline;
  /** The buffers only this pass reads, by their name in its WGSL. */
  own: Map<string, GPUBuffer>;
  /** Its arrays that a later pass reads. */
  shared: Set<string>;
}

/**
 * Writes `data` into the buffer the pass keeps under `name`. The queue keeps
 * writes and dispatches in order: the run before has read its own bytes by the
 * time these land.
 */
const rewrite = (
  device: GPUDevice,
  pass: Pass,
  name: string,
  data: ArrayBuffer,
  usage: number = GPUBufferUsage.STORAGE,
) => {
  let buffer = pass.own.get(name);
  // A buffer is as long as its array: `arrayLength` reads it from there.
  if (buffer?.size !== data.byteLength) {
    buffer?.destroy();
    buffer = create(device, data.byteLength, usage);
    pass.own.set(name, buffer);
  }
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
};

// --- Passes -------------------------------------------------------------------

/** A pass's output, with what the runtime needs to hand it to a later pass. */
interface Handle extends Grid {
  buffer: GPUBuffer;
  /** The arrays a later pass can read through what this one computed: it can hold indices into them. */
  buffers: Record<string, Shared>;
}

/** The layouts whose cells are nothing but floats, and how many. */
const FLOATS: Partial<Record<Layout["t"], number>> = {
  f32: 1,
  vec2f: 2,
  vec4f: 4,
};

const numbered = (wgsl: string) =>
  wgsl
    .split("\n")
    .map((line, i) => `${String(i + 1).padStart(4)} | ${line}`)
    .join("\n");

const run = (
  self: Pass,
  index: number,
  captures: Record<string, any>,
  [width, height]: readonly [number, number],
): Handle => {
  const { kernel } = self;
  if (![width, height].every((n) => Number.isInteger(n) && n > 0)) {
    throw new Error(
      `pass ${index} has the size ${width}×${height}: a size is two whole numbers above 0`,
    );
  }
  const device = gpu();
  device.pushErrorScope("validation");
  let { pipeline } = self;
  if (!pipeline) {
    stats.modules++;
    const module = device.createShaderModule({ code: kernel.wgsl });
    pipeline = self.pipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module, entryPoint: "main" },
    });
  }

  // What this pass can bind, by the name the WGSL knows it under: the grids it
  // captured, the arrays only it reads, and the ones a later pass reads too
  // (its own, and those the grids it captured point into).
  const grids: Record<string, GPUBuffer> = {};
  const own: Record<string, GPUBuffer> = {};
  const arrays: Record<string, Shared> = {};
  const values: Record<string, unknown> = {
    ...captures,
    // Read by the kernel only when its size is not known when compiling.
    _size: { x: width, y: height },
  };
  for (const grid of kernel.grids) {
    const captured = captures[grid.capture] as Handle;
    Object.assign(arrays, captured.buffers);
    grids[grid.global] = captured.buffer;
    // The size of a grid is only known here.
    values[`${grid.capture}_size`] = {
      x: captured.width,
      y: captured.height,
    };
  }
  for (const array of kernel.uploads) {
    const items = captures[array.capture] as unknown[];
    if (items.length === 0) {
      throw new Error(
        `${array.capture} is empty: a pass needs at least one item`,
      );
    }
    const data = encode(array.layout, items);
    if (self.shared.has(array.global)) {
      arrays[array.global] = share(device, data);
    } else {
      own[array.global] = rewrite(device, self, array.global, data);
    }
  }

  const out = take(device, stride(kernel.output) * width * height);
  const entries: GPUBindGroupEntry[] = [
    { binding: 0, resource: { buffer: out } },
  ];
  kernel.bindings.forEach((global, i) => {
    const buffer = grids[global] ?? own[global] ?? arrays[global]?.buffer;
    if (!buffer) {
      throw new Error(
        `pass ${index} reads ${global}, which no captured pass provides`,
      );
    }
    entries.push({ binding: i + 1, resource: { buffer } });
  });
  if (kernel.values) {
    const { layout, uniform } = kernel.values;
    const usage = uniform ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE;
    entries.push({
      binding: kernel.bindings.length + 1,
      resource: {
        buffer: rewrite(
          device,
          self,
          "_values",
          encode(layout, [values]),
          usage,
        ),
      },
    });
  }

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(
    0,
    device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }),
  );
  pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
  pass.end();
  device.queue.submit([encoder.finish()]);
  stats.dispatches++;
  const failure = device.popErrorScope();
  const refused = failure.then((error) =>
    error
      ? new Error(
          `pass ${index} was refused: ${error.message}\n${numbered(kernel.wgsl)}`,
        )
      : undefined,
  );

  const readBack = async (): Promise<Result> => {
    // The copy is queued before anything is awaited: the buffer is still this
    // pass's, whatever happens to the grid afterwards.
    const size = out.size;
    const copy = device.createBuffer({
      size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const commands = device.createCommandEncoder();
    commands.copyBufferToBuffer(out, 0, copy, 0, size);
    device.queue.submit([commands.finish()]);
    const error = await refused;
    if (error) {
      copy.destroy();
      throw error;
    }
    await copy.mapAsync(GPUMapMode.READ);
    const bytes = copy.getMappedRange().slice(0);
    copy.destroy();
    const view = new DataView(bytes);
    const step = stride(kernel.output);
    let decoded: unknown[] | undefined;
    return {
      width,
      height,
      // Decoded when asked for: a picture is painted from `data`.
      get values() {
        decoded ??= Array.from({ length: width * height }, (_, i) =>
          read(view, i * step, kernel.output),
        );
        return decoded;
      },
      ...(FLOATS[kernel.output.t] ? { data: new Float32Array(bytes) } : {}),
    };
  };

  const handle: Handle = {
    width,
    height,
    size: { x: width, y: height } as Handle["size"],
    buffer: out,
    buffers: arrays,
    at: gpuOnly("at"),
    then: (resolve, reject) => readBack().then(resolve, reject),
  };
  recycle.register(handle, out);
  trace.passes?.push({ kernel: index, grid: handle, failure: refused });
  return handle;
};

/** Called once by a compiled module, with what the compiler made of it. */
export const register = (manifest: Manifest) => {
  // What a pass binds that it neither uploaded nor captured as a grid is an
  // array an earlier pass uploaded: the grids it reads point into it.
  const shared = new Set(
    manifest.kernels.flatMap(({ bindings, uploads, grids }) => {
      const own = new Set([...uploads, ...grids].map(({ global }) => global));
      return bindings.filter((global) => !own.has(global));
    }),
  );
  const passes = manifest.kernels.map((kernel): Pass => ({
    kernel,
    own: new Map(),
    shared,
  }));
  return {
    /** A closure: on the CPU, no code runs. It is what it captured, and which function it is. */
    closure: (
      id: number,
      captures: Record<string, unknown>,
    ): ClosureRecord => ({ $closure: id, captures }),
    /** Stands where a function for the GPU was. */
    gpuOnly: () => gpuOnly<() => never>("this function"),
    /** One pass: uploads what the kernel captured, dispatches, and returns a handle. */
    compute: (
      index: number,
      captures: Record<string, any>,
      size: readonly [number, number],
    ) => run(passes[index], index, captures, size),
  };
};
/* eslint-enable @typescript-eslint/no-explicit-any */
