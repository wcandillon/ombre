import fs from "fs";
import path from "path";

import { vec2, vec3 } from "..";
import { compile } from "../compiler";

import { load } from "./setup/Programs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tuples: any;
let wgsl: string[];

beforeAll(async () => {
  const loaded = await load("src/__tests__/fixtures/tuples.tsx");
  tuples = loaded.program;
  wgsl = loaded.manifest.kernels.map((kernel) => kernel.wgsl);
});

const rings = [
  { radii: [1, 2], center: vec2(3, 4) },
  { radii: [5, 6], center: vec2(7, 8) },
];

test("a tuple is a WGSL array, held in place", () => {
  const [read] = wgsl;
  expect(read).toContain("points: array<vec2f, 3>,");
  expect(read).toContain("weights: array<f32, 4>,");
  expect(read).toContain("rings: array<Ring, 2>,");
  expect(read).toContain("radii: array<f32, 2>,");
  // No buffer for any of them: they are sent with the other values.
  expect(read).not.toContain("@binding(2)");
});

test("a closure and a kernel read the tuples they captured", async () => {
  const shape = tuples.nearest({ points: [vec2(0, 0), vec2(2, 0), vec2(3, 5)] });
  const { values } = await tuples.read(
    shape,
    [1, 2, 3, 4],
    rings,
    // A vec3f is aligned on 16 bytes: the second one starts 16 bytes in.
    [vec3(0.5, 0, 0), vec3(0, 0, 9)],
  );
  expect(values).toEqual([
    { x: 0, y: 1, z: 20, w: 9.5 },
    { x: 1, y: 2, z: 20, w: 9.5 },
    { x: 0, y: 3, z: 20, w: 9.5 },
    { x: 1, y: 4, z: 20, w: 9.5 },
  ]);
});

test("a tuple a pass computed is read back", async () => {
  const { values } = await tuples.echo(rings);
  expect(values).toEqual([rings.map(({ radii, center }) => ({ radii, center: { x: center.x, y: center.y } }))]);
});

test("a tuple whose items differ is refused", () => {
  const file = path.resolve(".retine", "mixed.tsx");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `import { compute, vec4, type Vec2 } from "@wcandillon/retine";
export const bad = (pair: [number, Vec2]) =>
  compute([1, 1], () => {
    "use gpu";
    return vec4(pair[0]);
  });
`,
  );
  expect(() => compile(file)).toThrow(/the items of \[number, Vec2\] are not all of one type/);
});
