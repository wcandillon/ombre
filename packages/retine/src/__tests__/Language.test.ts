import { vec2 } from "..";

import { load } from "./setup/Programs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let language: any;
let wgsl: string[];

beforeAll(async () => {
  const loaded = await load("src/__tests__/fixtures/language.tsx");
  language = loaded.program;
  wgsl = loaded.manifest.kernels.map((kernel) => kernel.wgsl);
});

const color = (x: number, y: number, z: number, w: number) => ({ x, y, z, w });

test("objects are made on the GPU, and chosen with ? :", async () => {
  const a = language.disc({ c: vec2(0, 0), r: 1, material: 1 });
  const b = language.disc({ c: vec2(4, 0), r: 1, material: 2 });
  const { values } = await language.objects(a, b);
  expect(values).toEqual([
    color(-1, 1, 0, 10),
    // A tie: `a.dist < b.dist` is false, so b.
    color(1, 2, 2, 20),
    color(-1, 2, 0, 20),
  ]);
  // A struct is chosen with if: select only takes numbers and vectors.
  expect(wgsl[0]).toMatch(/var _c\d*: Hit;/);
});

test("a pass computes structs", async () => {
  const { values } = await language.hits();
  expect(values).toEqual([
    { dist: 0, material: 7 },
    { dist: 1, material: 7 },
  ]);
});

/** PCG's hash, as the GPU computes it. */
const pcg = (x: number) => {
  const state = (Math.imul(x, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
};

test("integers wrap, shift and index", async () => {
  const { values } = await language.integers([1, 2, 3, 4]);
  const signed = [-2, -1, 0, 1];
  expect(values).toEqual(
    [0, 1, 2, 3].map((i) =>
      color(pcg(i) % 1000, [1, 2, 3, 4][i] + 300, 2 | 4, signed[i] * 3 + (~signed[i] & 1)),
    ),
  );
  const integers = wgsl.find((code) => code.includes("fn hash"))!;
  expect(integers).toContain("fn hash(_a0: u32, _ctx: Ctx) -> u32");
  expect(integers).toContain("747796405u");
  expect(integers).toContain("var k = 0u;");
});

test("? : computes one side, switch and do...while", async () => {
  const { values } = await language.flow();
  expect(values).toEqual([
    color(-1, 10, 1, 2),
    color(-1, 20, 1, 2),
    color(16, 20, 2, 2),
    color(24, 30, 3, 1),
  ]);
  const flow = wgsl.find((code) => code.includes("fn expensive"))!;
  expect(flow).not.toMatch(/select\([^\n]*expensive/);
});

test("some, every, findIndex and reduce", async () => {
  const { values } = await language.searches([1, 3, 5], [10, 20]);
  expect(values).toEqual([color(1, 1, 9, 30)]);
});
