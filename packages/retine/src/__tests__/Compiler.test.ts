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
    expect(js).toContain("const tiles = __gpu.compute(1, { drawings });");
    expect(js).toContain("const image = __gpu.compute(2, { tiles });");
    // What runs on the GPU is gone from it.
    expect(js).not.toContain("use gpu");
    expect(js).not.toContain("<Drawings");
  });

  test("on the GPU, one module per pass", async () => {
    const { manifest } = await load("src/__tests__/fixtures/scene.tsx");
    const [onePass, tilePass, pixelPass] = manifest.kernels;
    expect(manifest.kernels).toHaveLength(3);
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

describe("what is refused", () => {
  test("code the GPU cannot run, with its place", () => {
    expect(() =>
      compileText(
        "refused.tsx",
        `import { compute, vec4 } from "retine";
export const bad = () =>
  compute([2, 2], () => {
    "use gpu";
    switch (2) {}
    return vec4(1);
  });
`,
      ),
    ).toThrow(/refused\.tsx:5:5 this statement is not supported on the GPU/);
  });

  test("a program that does not type-check", () => {
    expect(() =>
      compileText(
        "mistyped.tsx",
        `import { compute, length, vec4 } from "retine";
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
