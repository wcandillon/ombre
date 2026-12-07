import fs from "fs";
import path from "path";

import { color, colors, tuple, vec2, vec3, type Tuple, type Vec4 } from "..";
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

test("Tuple<T, N> is a tuple, and tuple() makes one on both sides", async () => {
  const made = wgsl[2];
  expect(made).toContain("weights: array<f32, 4>,");
  expect(made).toContain("array<vec2f, 2>(vec2f(1.0, 2.0), vec2f(3.0, 4.0))");
  // Where it stands asks for integers: its items are.
  expect(made).toContain("array<u32, 2>(7u, 8u)");
  const { values } = await tuples.made(tuple(1, 2, 3, 4));
  expect(values).toEqual([{ x: 5, y: 4, z: 3, w: 19 }]);
});

test("a function takes tuples of any length: one version per length", async () => {
  const totals = wgsl[3];
  expect(totals).toContain("fn total(_a0: array<f32, 2>, _ctx: Ctx) -> f32");
  expect(totals).toContain("fn total_2(_a0: array<f32, 3>, _ctx: Ctx) -> f32");
  const { values } = await tuples.totals(tuple(1, 2), tuple(1, 2, 3));
  expect(values).toEqual([{ x: 5, y: 9, z: 0, w: 0 }]);
});

test("the types of tuples", () => {
  // Numbers are not kept as literals: an item can change.
  const pair = tuple(0, 0);
  pair[0] += 1;
  // Names are, so that they can be mapped to colors, and the length is kept.
  const [, , yellow]: Tuple<Vec4, 3> = tuple("cyan", "magenta", "yellow").map(color);
  const stops: [Vec4, Vec4, Vec4] = colors(["cyan", "magenta", "yellow"]);
  expect(stops[2]).toEqual(yellow);
  // @ts-expect-error three stops are not two
  const short: Tuple<Vec4, 2> = stops;
  // When the length is not known, an array.
  const names: ("cyan" | "magenta")[] = ["cyan"];
  const some: Vec4[] = colors(names);
  expect([pair, short.length, some.length]).toEqual([[1, 0], 3, 1]);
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
