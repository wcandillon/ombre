import fs from "fs";
import path from "path";

import { compile } from "../compiler";

import { load } from "./setup/Programs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let program: any;
let wgsl: string;

beforeAll(async () => {
  const loaded = await load("src/__tests__/fixtures/pointers.tsx");
  program = loaded.program;
  wgsl = loaded.manifest.kernels[0].wgsl;
});

test("a parameter whose fields change is a pointer", () => {
  expect(wgsl).toMatch(/fn next\(_a0: ptr<function, \w+>/);
  expect(wgsl).toMatch(/fn jitter\(_a0: ptr<function, \w+>/);
  expect(wgsl).toMatch(/fn swap\(_a0: ptr<function, array<f32, 2>>/);
  // A parameter given a new value is copied, not pointed to.
  expect(wgsl).toMatch(/fn reassigned\(_a0: vec2f/);
  // A const whose fields change is a var.
  expect(wgsl).toContain("var random = ");
});

test("the caller sees what the function changed", async () => {
  const { values } = await program.pointers();
  expect(values).toEqual([{ x: 1, y: 2, z: 209, w: 1 }]);
});

const refused = (name: string, text: string) => {
  const file = path.resolve(".retine", `${name}.tsx`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return () => compile(file);
};

test("what a pass captured cannot be changed", () => {
  expect(
    refused(
      "captured",
      `import { compute, vec4 } from "@wcandillon/retine";
interface State { n: number }
const bump = (s: State) => {
  "use gpu";
  s.n += 1;
};
export const bad = (state: State) =>
  compute([1, 1], () => {
    "use gpu";
    bump(state);
    return vec4(state.n);
  });
`,
    ),
  ).toThrow(/what a pass or a closure captured cannot be changed on the GPU/);
});

test("a closure cannot change what it is passed", () => {
  expect(
    refused(
      "closure",
      `import { compute, vec4, type Vec2 } from "@wcandillon/retine";
type Shape = (p: Vec2) => number;
const moved = ({ d }: { d: number }): Shape => (p) => {
  "use gpu";
  p.x += d;
  return p.x;
};
export const shape = moved({ d: 1 });
export const bad = (s: Shape) =>
  compute([1, 1], (cell) => {
    "use gpu";
    return vec4(s(cell));
  });
`,
    ),
  ).toThrow(/a closure cannot change what it is passed/);
});
