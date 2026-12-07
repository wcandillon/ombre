import fs from "fs";
import path from "path";

import { color, colors } from "../colors";
import { compile } from "../compiler";

import { load } from "./setup/Programs";

// Colors are made on the CPU: a name or hex becomes a vector before it crosses.
test("names and hex", () => {
  expect(color("cyan")).toEqual({ x: 0, y: 1, z: 1, w: 1 });
  expect(color("#f0f")).toEqual({ x: 1, y: 0, z: 1, w: 1 });
  expect(color("#ff000080")).toEqual({ x: 1, y: 0, z: 0, w: 128 / 255 });
  expect(color("#0000")).toEqual({ x: 0, y: 0, z: 0, w: 0 });
});

test("a tuple keeps its length", () => {
  const [a, b, c] = colors(["white", "black", "#808080"]);
  expect([a.x, b.x, c.x]).toEqual([1, 0, 128 / 255]);
});

test("not a color", () => {
  expect(() => color("#12")).toThrow("not a color: #12");
  // @ts-expect-error not a name
  expect(() => color("cyna")).toThrow("not a color: cyna");
});

// On the GPU, a color known when compiling is the vector it is: no string
// crosses, and a constant of the module can be a color.
test("on the GPU, a name or hex known when compiling", async () => {
  const file = path.resolve(".retine", "palette.tsx");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `import { color, compute, mix, type Color } from "@wcandillon/retine";
const SKY: Color = "#72bcfa";
const GRASS = color("#008856");
export const run = () =>
  compute([3, 1], (p) => {
    "use gpu";
    return p.x < 1 ? color(SKY) : p.x < 2 ? GRASS : mix(color("cyan"), color("#0000"), 0.5);
  });
`,
  );
  const { program, manifest } = await load(".retine/palette.tsx");
  expect(manifest.kernels[0].wgsl).toContain("vec4f(0.0, 0.5333333333333333, 0.33725490196078434, 1.0)");
  const { values } = await program.run();
  const close = (v: { x: number; y: number; z: number; w: number }) =>
    expect.objectContaining({
      x: expect.closeTo(v.x, 6),
      y: expect.closeTo(v.y, 6),
      z: expect.closeTo(v.z, 6),
      w: expect.closeTo(v.w, 6),
    });
  expect(values).toEqual([
    close(color("#72bcfa")),
    close(color("#008856")),
    close({ x: 0, y: 0.5, z: 0.5, w: 0.5 }),
  ]);
});

test("on the GPU, a color not known when compiling is refused", () => {
  const file = path.resolve(".retine", "unknown-color.tsx");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `import { color, compute } from "@wcandillon/retine";
export const run = () =>
  compute([2, 1], (p) => {
    "use gpu";
    return color(p.x < 1 ? "white" : "black");
  });
`,
  );
  expect(() => compile(file)).toThrow(/unknown-color\.tsx:5:12 on the GPU, color\(\) takes a name or hex known when compiling/);
});
