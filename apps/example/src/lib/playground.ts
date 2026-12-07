// What the page does with a program: have it compiled, load its CPU half, and
// call its `render` every frame.

import type { RenderContext } from "@wcandillon/retine";
import precompiled from "virtual:compiled";

import { examples, modules as originals } from "./examples";
import { RUNTIME } from "./links";

/** What the dev server answers to /compile. */
export interface Compiled {
  /** The CPU half: an ES module. */
  js: string;
  /** The URL the program imports the language from. */
  runtime: string;
  /** The GPU half: one WGSL module per pass. */
  kernels: {
    wgsl: string;
    width?: number;
    height?: number;
    /** What one cell holds: `vec4f` for colors. */
    output: { t: string };
  }[];
}

interface Result {
  width: number;
  height: number;
  values: unknown[];
}

/** What a tile pass keeps for a tile: the element its pixels render. */
interface TileElement {
  component: string;
  props: { drawings?: number[] };
}

export interface Stats {
  modules: number;
  dispatches: number;
}

/** One of the pictures of a frame: a pass `render` returned. */
export interface Picture {
  /** Its key, when `render` returned several: what it says under it. */
  label?: string;
  /** Its size, which the program may have chosen smaller than asked. */
  width: number;
  height: number;
}

/** What one frame did. */
export interface Frame {
  /** How many passes it ran. */
  passes: number;
  pictures: Picture[];
}

/** Compiles a program, with the texts of the modules it imports, by their names. */
export const compileSource = async (
  source: string,
  modules: Record<string, string> = {},
): Promise<Compiled> => {
  if (import.meta.env.PROD) {
    return precompiledFor(source, modules);
  }
  const response = await fetch("/compile", {
    method: "POST",
    body: JSON.stringify({ source, modules }),
  });
  const answer = await response.json();
  if (answer.error) {
    throw new Error(answer.error);
  }
  return answer;
};

/**
 * On the static site, there is no server to compile: an example runs as the
 * build compiled it, and an edited program, or module, waits for the dev
 * server.
 */
const precompiledFor = (
  source: string,
  modules: Record<string, string>,
): Compiled => {
  const example = examples.find((each) => each.source === source);
  const edited = Object.entries(modules).some(
    ([name, text]) => originals[name] !== text,
  );
  const compiled = example && !edited && precompiled[example.id];
  if (!compiled) {
    throw new Error(
      "This page runs the examples as they were compiled with the site. To run an edited program or module, start the playground with its compiler: yarn workspace example dev",
    );
  }
  // The language is a chunk of the site, imported by its URL.
  const runtime = new URL(
    `${import.meta.env.BASE_URL}assets/retine.js`,
    location.href,
  ).href;
  return {
    ...compiled,
    js: compiled.js.replaceAll(
      JSON.stringify(RUNTIME),
      JSON.stringify(runtime),
    ),
    runtime,
  };
};

let devicePromise: Promise<GPUDevice> | undefined;

const getDevice = () =>
  (devicePromise ??= (async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) {
      throw new Error("WebGPU is not available in this browser");
    }
    return adapter.requestDevice();
  })());

export interface Program {
  /**
   * Draws one frame, each of its pictures on a canvas of `canvases` (one that
   * is missing is skipped). Resolves once the GPU is done with it.
   */
  frame: (
    context: RenderContext,
    canvases: (HTMLCanvasElement | null)[],
  ) => Promise<Frame>;
  stats: () => Stats;
}

/** A grid as the runtime hands it out: it knows the buffer it lives in. */
interface Handle extends PromiseLike<Result> {
  width: number;
  height: number;
  buffer?: GPUBuffer;
}

/** A pass that ran, as the runtime traces it: which kernel, what it computed, and whether the GPU refused it. */
interface Traced {
  kernel: number;
  grid: Handle;
  failure: Promise<Error | undefined>;
}

// Draws a grid of vec4 colors on a canvas, from the buffer the pass wrote:
// one fragment per cell, and nothing is read back.
const PRESENT = /* wgsl */ `
@group(0) @binding(0) var<storage, read> colors: array<vec4f>;
@group(0) @binding(1) var<uniform> size: vec2u;

@vertex
fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let cell = vec2u(at.xy);
  return vec4f(saturate(colors[cell.y * size.x + cell.x].rgb), 1.0);
}
`;

type Present = (grid: Handle) => void;

const presenters = new WeakMap<HTMLCanvasElement, Present>();

const presenter = (device: GPUDevice, canvas: HTMLCanvasElement): Present => {
  const known = presenters.get(canvas);
  if (known) {
    return known;
  }
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const module = device.createShaderModule({ code: PRESENT });
  const pipeline = device.createRenderPipeline({
    layout: "auto",
    vertex: { module, entryPoint: "vertex" },
    fragment: { module, entryPoint: "fragment", targets: [{ format }] },
  });
  const size = device.createBuffer({
    size: 8,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const present: Present = ({ width, height, buffer }) => {
    if (!buffer || buffer.size !== width * height * 16) {
      throw new Error("the picture of a program is a grid of vec4 colors");
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    device.queue.writeBuffer(size, 0, new Uint32Array([width, height]));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: { buffer: size } },
        ],
      }),
    );
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
  presenters.set(canvas, present);
  return present;
};

const PALETTE = [
  [37, 99, 235],
  [234, 179, 8],
  [22, 163, 74],
  [220, 38, 38],
];

/**
 * One square per tile, in the color of the component the tile handed its
 * pixels. When that component got a list of drawings, the more it holds, the
 * darker the square.
 */
const paintTiles = (
  canvas: HTMLCanvasElement,
  { width, height, values }: Result,
) => {
  const tiles = values as TileElement[];
  if (typeof tiles[0]?.component !== "string") {
    throw new Error("a picture is a grid of vec4 colors, or of elements");
  }
  const components = [...new Set(tiles.map((tile) => tile.component))].sort();
  const most = Math.max(
    1,
    ...tiles.map((tile) => tile.props.drawings?.length ?? 0),
  );
  canvas.width = width;
  canvas.height = height;
  const pixels = new Uint8ClampedArray(width * height * 4);
  tiles.forEach((tile, i) => {
    const color = PALETTE[components.indexOf(tile.component) % PALETTE.length];
    const kept = tile.props.drawings?.length;
    const light = kept === undefined ? 0.35 : 0.9 - 0.75 * (kept / most);
    pixels.set([...color.map((c) => c + (255 - c) * light), 255], i * 4);
  });
  canvas
    .getContext("2d")!
    .putImageData(new ImageData(pixels, width, height), 0, 0);
};

/** How often a picture of tiles is painted again, at most, in milliseconds. */
const TILES_EVERY = 100;

/**
 * The canvases of tiles being painted, and when each one was last painted.
 * A picture of tiles is read back to the CPU and decoded: the frames do not
 * wait for it, or they would stutter. One is painted at a time per canvas,
 * a few times a second, with the tiles of the frame that asked for it.
 */
const tilesPainted = new WeakMap<HTMLCanvasElement, number>();
const tilesPainting = new WeakSet<HTMLCanvasElement>();

const isGrid = (value: unknown): value is Handle =>
  typeof (value as Handle | undefined)?.then === "function";

/**
 * Loads the CPU half of a compiled program. It is an ES module, imported from
 * a blob; the language it imports is the one this page configures.
 */
export const loadProgram = async (compiled: Compiled): Promise<Program> => {
  const runtime = await import(/* @vite-ignore */ compiled.runtime);
  const device = await getDevice();
  runtime.configure({ device });
  let tilesFailure: unknown;
  const url = URL.createObjectURL(
    new Blob([compiled.js], { type: "text/javascript" }),
  );
  const program = await import(/* @vite-ignore */ url).finally(() =>
    URL.revokeObjectURL(url),
  );
  if (typeof program.render !== "function") {
    throw new Error(
      "a playground program exports `render({ time, frame, mouse, width, height, scale })`",
    );
  }
  return {
    frame: async (context, canvases) => {
      // What went wrong painting tiles, since the last frame.
      if (tilesFailure) {
        const failure = tilesFailure;
        tilesFailure = undefined;
        throw failure;
      }
      // Every pass of the frame is traced: what the GPU refused is reported.
      const traced: Traced[] = [];
      runtime.trace.passes = traced;
      let out;
      try {
        out = program.render({ ...context, mouse: { ...context.mouse } });
      } finally {
        runtime.trace.passes = undefined;
      }
      // One pass, or an object of passes: one picture each, under its key.
      const pictures: [string | undefined, Handle][] = isGrid(out)
        ? [[undefined, out]]
        : Object.entries(out ?? {}).filter((entry): entry is [string, Handle] =>
            isGrid(entry[1]),
          );
      if (pictures.length === 0) {
        throw new Error(
          "`render` returns a pass, or an object of passes: one picture each",
        );
      }
      await Promise.all(
        pictures.map(async ([, grid], i) => {
          const canvas = canvases[i];
          if (!canvas) {
            return;
          }
          // Colors are drawn from the GPU; elements are read back. A pass of
          // an earlier frame is not traced: its buffer says what it holds.
          const kernel = traced.find((pass) => pass.grid === grid)?.kernel;
          const colors =
            kernel === undefined
              ? grid.buffer?.size === grid.width * grid.height * 16
              : compiled.kernels[kernel].output.t === "vec4f";
          if (colors) {
            presenter(device, canvas)(grid);
          } else if (
            !tilesPainting.has(canvas) &&
            performance.now() - (tilesPainted.get(canvas) ?? -Infinity) >=
              TILES_EVERY
          ) {
            // The copy is queued now; the frame does not wait for it.
            tilesPainting.add(canvas);
            Promise.resolve(grid)
              .then((result) => paintTiles(canvas, result))
              .catch((failure) => {
                tilesFailure = failure;
              })
              .finally(() => {
                tilesPainting.delete(canvas);
                tilesPainted.set(canvas, performance.now());
              });
          }
        }),
      );
      const refused = (
        await Promise.all(traced.map(({ failure }) => failure))
      ).find(Boolean);
      if (refused) {
        throw refused;
      }
      await device.queue.onSubmittedWorkDone();
      return {
        passes: traced.length,
        pictures: pictures.map(([label, { width, height }]) => ({
          label,
          width,
          height,
        })),
      };
    },
    stats: () => ({ ...runtime.stats }),
  };
};
