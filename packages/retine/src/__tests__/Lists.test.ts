import fs from "fs";
import path from "path";

import { vec2 } from "..";
import { compile } from "../compiler";

import { load } from "./setup/Programs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lists: any;
let wgsl: string[];

beforeAll(async () => {
  const loaded = await load("src/__tests__/fixtures/lists.tsx");
  lists = loaded.program;
  wgsl = loaded.manifest.kernels.map((kernel) => kernel.wgsl);
});

test("a tuple maps to a tuple of the same length", async () => {
  expect(wgsl[0]).toContain(": array<vec2f, 3>;");
  const { values } = await lists.moved([vec2(1, 2), vec2(3, 4), vec2(5, 6)], 2);
  expect(values).toEqual([
    { x: 2, y: 4 },
    { x: 7, y: 9 },
    { x: 12, y: 14 },
  ]);
});

test("a tuple filters to the items it keeps, held in place", async () => {
  expect(wgsl[1]).toContain(
    "struct List_vec2f_4 {\n  count: u32,\n  items: array<vec2f, 4>,\n}",
  );
  // Nothing is uploaded: the tuple and what is kept of it are values.
  expect(wgsl[1]).not.toContain("@binding(2)");
  const { values } = await lists.near(
    [vec2(1, 0), vec2(5, 5), vec2(0, 2), vec2(9, 0)],
    3,
  );
  expect(values).toEqual([
    [
      { x: 1, y: 0 },
      { x: 0, y: 2 },
    ],
  ]);
});

test("filter, map and reduce chain on a tuple", async () => {
  const { values } = await lists.total([0.5, 2, 3, 1]);
  // 2 and 3 are kept, doubled to 4 and 6.
  expect(values).toEqual([{ x: 10, y: 2, z: 4, w: 0 }]);
});

test("a List type sets the capacity of a filtered array", async () => {
  expect(wgsl[3]).toContain(
    "struct View2 {\n  count: u32,\n  items: array<u32, 2>,\n}",
  );
  const balls = [
    { center: vec2(1, 1), radius: 20 },
    { center: vec2(2, 2), radius: 5 },
    { center: vec2(3, 3), radius: 5 },
    { center: vec2(4, 4), radius: 5 },
  ];
  // Three are small: the third is dropped, past the capacity of 2.
  const { values } = await lists.smallest(balls);
  expect(values).toEqual([
    [
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ],
  ]);
});

test("map on a whole array is refused", () => {
  const file = path.resolve(".retine", "map-array.tsx");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `import { compute } from "@wcandillon/retine";
export const bad = (radii: number[]) =>
  compute([1, 1], () => {
    "use gpu";
    return radii.map((r) => r * 2).length;
  });
`,
  );
  expect(() => compile(file)).toThrow(/map on an array would make a new buffer/);
});
