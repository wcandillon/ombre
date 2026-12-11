import { clamp, cross, dot, length, mix, mod, normalize, round, smoothstep, step, vec2, vec3, vec4 } from "..";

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

// On the CPU, a vector is plain data, whatever it is made from: one number
// for every component, one number per component, or smaller vectors.
test("vectors, made on the CPU", () => {
  expect(vec2(1, 2)).toEqual({ x: 1, y: 2 });
  expect(vec2(3)).toEqual({ x: 3, y: 3 });
  expect(vec3(1, 2, 3)).toEqual({ x: 1, y: 2, z: 3 });
  expect(vec3(4)).toEqual({ x: 4, y: 4, z: 4 });
  expect(vec3(vec2(1, 2), 3)).toEqual({ x: 1, y: 2, z: 3 });
  expect(vec4(1, 2, 3, 4)).toEqual({ x: 1, y: 2, z: 3, w: 4 });
  expect(vec4(5)).toEqual({ x: 5, y: 5, z: 5, w: 5 });
  expect(vec4(vec3(1, 2, 3), 4)).toEqual({ x: 1, y: 2, z: 3, w: 4 });
  expect(vec4(vec2(1, 2), 3, 4)).toEqual({ x: 1, y: 2, z: 3, w: 4 });
});

// On the CPU, WGSL's functions compute what they do on the GPU, component by
// component: what a pass captures can be prepared with them.
test("WGSL's functions, on the CPU", () => {
  expect(mix(vec2(0, 10), vec2(10, 20), 0.25)).toEqual({ x: 2.5, y: 12.5 });
  expect(clamp(vec3(-1, 0.5, 2), 0, 1)).toEqual({ x: 0, y: 0.5, z: 1 });
  expect(step(vec2(1, 1), vec2(0.5, 1))).toEqual({ x: 0, y: 1 });
  expect(smoothstep(0, 2, 1)).toBe(0.5);
  // Halfway, to the even number, like WGSL.
  expect([round(0.5), round(1.5), round(2.5), round(-1.5), round(1.4)]).toEqual([0, 2, 2, -2, 1]);
  expect(mod(-1, 4)).toBe(3);
  expect(length(vec2(3, 4))).toBe(5);
  expect(dot(vec3(1, 2, 3), vec3(4, 5, 6))).toBe(32);
  expect(normalize(vec2(0, 2))).toEqual({ x: 0, y: 1 });
  expect(cross(vec3(1, 0, 0), vec3(0, 1, 0))).toEqual({ x: 0, y: 0, z: 1 });
});
