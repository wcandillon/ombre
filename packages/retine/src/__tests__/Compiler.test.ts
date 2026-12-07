import fs from "fs";
import path from "path";

import { compile } from "../compiler";

import { load } from "./setup/Programs";

/** Compiles a program given as text. */
const compileText = (name: string, text: string) => {
  const file = path.resolve(".retine", name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return compile(file);
};

describe("the two halves of a program", () => {
  test("on the CPU, a closure is what it captured", async () => {
    const { js } = await load("src/__tests__/fixtures/scene.tsx");
    expect(js).toContain("const circle = ({ c, r }) => __gpu.closure(1, { c, r });");
    expect(js).toContain("const tiles = __gpu.compute(1, { drawings }, [16, 16]);");
    expect(js).toContain("const image = __gpu.compute(2, { tiles }, [256, 256]);");
    // What runs on the GPU is gone from it.
    expect(js).not.toContain("use gpu");
    expect(js).not.toContain("<Drawings");
  });

  test("on the GPU, one module per pass", async () => {
    const { manifest } = await load("src/__tests__/fixtures/scene.tsx");
    const [onePass, tilePass, pixelPass] = manifest.kernels;
    // The fixture calls `compute` seven times.
    expect(manifest.kernels).toHaveLength(7);
    expect([tilePass.width, tilePass.height]).toEqual([16, 16]);
    // The tile pass filters, the pixel pass loops over what was kept.
    expect(tilePass.wgsl).toContain("fn Tile(");
    expect(tilePass.wgsl).not.toContain("fn Drawings(");
    expect(pixelPass.wgsl).toContain("fn Drawings(");
    expect(pixelPass.wgsl).toContain("_props.drawings.count");
    expect(onePass.wgsl).toContain("arrayLength(&pass0_drawings)");
    // The pixel pass reads the scene the tile pass uploaded, and what it computed.
    expect(pixelPass.uploads).toEqual([]);
    expect(pixelPass.bindings).toEqual(["pass1_drawings", "grid_tiles"]);
  });

  test("a layout comes from the types", async () => {
    const { manifest } = await load("src/__tests__/fixtures/scene.tsx");
    const [{ uploads }] = manifest.kernels;
    // Drawing { shape, shade }: two closures, each a kind and its captures,
    // placed by WGSL's rules (a vec4f is aligned on 16 bytes).
    expect(uploads[0].layout).toMatchObject({
      t: "struct",
      size: 80,
      fields: [
        { name: "shape", offset: 0, layout: { t: "union", size: 24 } },
        { name: "shade", offset: 32, layout: { t: "union", size: 48 } },
      ],
    });
  });
});

describe("the size of a pass", () => {
  test("computed on the CPU: one shader for every size", async () => {
    const file = path.resolve(".retine", "sized.tsx");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `import { compute, useCompute, vec4 } from "@wcandillon/retine";
export const fill = (width: number, height: number) =>
  compute([width, height], (cell) => {
    "use gpu";
    const { screen } = useCompute();
    return vec4(cell.x, cell.y, screen.x, screen.y);
  });
`,
    );
    const { program, manifest } = await load(".retine/sized.tsx");
    const [kernel] = manifest.kernels;
    // Not known when compiling: the size is a value the runtime sends.
    expect(kernel.width).toBeUndefined();
    expect(kernel.wgsl).toContain("let _size = vec2u(_values._size);");
    const small = await program.fill(3, 2);
    expect([small.width, small.height, small.values.length]).toEqual([3, 2, 6]);
    expect(small.values[5]).toEqual({ x: 2, y: 1, z: 3, w: 2 });
    const large = await program.fill(5, 4);
    expect(large.values).toHaveLength(20);
    expect(large.values[19]).toEqual({ x: 4, y: 3, z: 5, w: 4 });
    expect(() => program.fill(2.5, 2)).toThrow(/two whole numbers above 0/);
  });

  test("known when compiling: pasted into the shader", async () => {
    const { manifest } = await load("src/__tests__/fixtures/scene.tsx");
    expect(manifest.kernels[1].wgsl).toContain("let _size = vec2u(16u, 16u);");
  });
});

describe("the values a pass captured", () => {
  test("numbers and vectors: a uniform buffer", async () => {
    const { manifest } = await load("src/__tests__/fixtures/scene.tsx");
    const pixelPass = manifest.kernels[2];
    expect(pixelPass.wgsl).toContain("var<uniform> _values: Values;");
    expect(pixelPass.values?.uniform).toBe(true);
  });

  test("an object starts on 16 bytes, as a uniform buffer wants it", async () => {
    const file = path.resolve(".retine", "captured-object.tsx");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `import { compute, vec4 } from "@wcandillon/retine";
interface Coefficients {
  a: number;
  b: number;
  c: number;
}
export const run = (gain: number, k: Coefficients, bias: number) =>
  compute([1, 1], () => {
    "use gpu";
    return vec4(gain, k.a + k.b, k.c, bias);
  });
`,
    );
    const { program, manifest } = await load(".retine/captured-object.tsx");
    const [{ wgsl, values }] = manifest.kernels;
    expect(wgsl).toContain("var<uniform> _values: Values;");
    // 12 bytes of three numbers: moved to 16, and made 16 long.
    expect(wgsl).toContain("@align(16) @size(16) k: Coefficients,");
    expect(values).toMatchObject({
      uniform: true,
      layout: {
        size: 48,
        fields: [
          { name: "gain", offset: 0 },
          { name: "k", offset: 16 },
          { name: "bias", offset: 32 },
        ],
      },
    });
    const image = await program.run(2, { a: 1, b: 2, c: 4 }, 5);
    expect(image.values).toEqual([{ x: 2, y: 3, z: 4, w: 5 }]);
  });

  test("a tuple or a closure: a storage buffer", async () => {
    const file = path.resolve(".retine", "captured-tuple.tsx");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `import { compute, vec4, type Vec2 } from "@wcandillon/retine";
type Shape = (p: Vec2) => number;
export const offset = ({ by }: { by: number }): Shape => (p) => {
  "use gpu";
  return p.x + by;
};
export const pair = (weights: [number, number]) =>
  compute([1, 1], () => {
    "use gpu";
    return vec4(weights[0], weights[1], 0, 0);
  });
export const probe = (shape: Shape) =>
  compute([1, 1], (p) => {
    "use gpu";
    return shape(p);
  });
`,
    );
    const { program, manifest } = await load(".retine/captured-tuple.tsx");
    for (const { wgsl, values } of manifest.kernels) {
      expect(wgsl).toContain("var<storage, read> _values: Values;");
      expect(values?.uniform).toBe(false);
    }
    expect((await program.pair([3, 4])).values).toEqual([{ x: 3, y: 4, z: 0, w: 0 }]);
    expect((await program.probe(program.offset({ by: 7 }))).values).toEqual([7]);
  });
});

describe("names", () => {
  test("a name WGSL refuses is renamed", async () => {
    const file = path.resolve(".retine", "names.tsx");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `import { compute, mod, vec2, vec4, type Vec2 } from "@wcandillon/retine";
type Shape = (p: Vec2) => number;
interface Item {
  shape: Shape;
  type: number;
}
const shift = ({ self, ref }: { self: number; ref: number }): Shape => (p) => {
  "use gpu";
  return p.x * self + ref;
};
const target = (ref: number) => {
  "use gpu";
  const self = ref * 2;
  return self;
};
const Module = ({ items, filter }: { items: Item[]; filter: number }) => {
  "use gpu";
  const ref = filter;
  let module = 0;
  for (const { shape, type } of items) {
    module += shape(vec2(ref, 0)) + type;
  }
  let floor = 0;
  for (let handle = 0; handle < 3; handle++) {
    floor += handle;
  }
  return vec4(target(ref), floor, mod(ref, 4), module);
};
export const run = (filter: number) => {
  const items: Item[] = [{ shape: shift({ self: 2, ref: 1 }), type: 100 }];
  return compute([1, 1], () => <Module items={items} filter={filter} />);
};
`,
    );
    const { program, manifest } = await load(".retine/names.tsx");
    const [{ wgsl }] = manifest.kernels;
    // Reserved words: locals, functions, captures, fields and props.
    expect(wgsl).toContain("let ref_ = _props.filter_;");
    expect(wgsl).toContain("fn target_(");
    expect(wgsl).toContain("_env.self_");
    expect(wgsl).toContain("type_: f32,");
    // A local named after a built-in would hide the one \`mod\` is written with.
    expect(wgsl).toContain("var floor_ = 0.0;");
    expect(wgsl).toContain("floor(ref_ / 4.0)");
    // What the CPU uploads keeps the names of the program.
    const { values } = await program.run(10);
    expect(values).toEqual([{ x: 20, y: 3, z: 2, w: 121 }]);
  });
});

describe("what is refused", () => {
  test("code the GPU cannot run, with its place", () => {
    expect(() =>
      compileText(
        "refused.tsx",
        `import { compute, vec4 } from "@wcandillon/retine";
export const bad = () =>
  compute([2, 2], () => {
    "use gpu";
    try {} finally {}
    return vec4(1);
  });
`,
      ),
    ).toThrow(/refused\.tsx:5:5 this statement is not supported on the GPU/);
  });

  test("a pass that binds more storage buffers than a GPU allows", () => {
    /** A pass that reads `n` grids: with what it computes, `n + 1` storage buffers. */
    const reading = (n: number, captured = "") => {
      const grids = Array.from({ length: n }, (_, i) => `g${i}`);
      return `import { compute, type Grid } from "@wcandillon/retine";
export const sum = (${grids.map((grid) => `${grid}: Grid<number>`).join(", ")}${captured && `, ${captured}`}) =>
  compute([2, 2], (p) => {
    "use gpu";
    return ${grids.map((grid) => `${grid}.at(p)`).join(" + ")}${captured && " + pair[0]"};
  });
`;
    };
    const [{ bindings }] = compileText("crowded.tsx", reading(7)).manifest.kernels;
    expect(bindings).toHaveLength(7);
    expect(() => compileText("crowded.tsx", reading(8))).toThrow(
      /crowded\.tsx:3:3 this pass binds 9 storage buffers, and a GPU allows 8: what it computes, grid_g0, .*grid_g7\n/,
    );
    // A tuple keeps the values in a storage buffer: one more.
    expect(() => compileText("crowded.tsx", reading(7, "pair: [number, number]"))).toThrow(
      /this pass binds 9 storage buffers, and a GPU allows 8: what it computes, grid_g0, .*grid_g6, and the values it captured/,
    );
  });

  test("a program that does not type-check", () => {
    expect(() =>
      compileText(
        "mistyped.tsx",
        `import { compute, length, vec4 } from "@wcandillon/retine";
export const bad = () =>
  compute([2, 2], () => {
    "use gpu";
    return vec4(length(1));
  });
`,
      ),
    ).toThrow(/mistyped\.tsx.*TS2345/s);
  });
});
