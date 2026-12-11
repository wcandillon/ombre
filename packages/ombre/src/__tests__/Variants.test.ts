import { vec2, vec4 } from "..";

import { checkImageData } from "./setup/PngUtils";
import { differing, load, tileImage, toImage, type Tile } from "./setup/Programs";

const CYAN = vec4(0, 1, 1, 1);
const MAGENTA = vec4(1, 0, 1, 1);
const RED = vec4(1, 0, 0, 1);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let variants: any;

beforeAll(async () => {
  ({ program: variants } = await load("src/__tests__/fixtures/variants.tsx"));
});

test("two kinds of shape and of shade are told apart", async () => {
  const drawings = [
    {
      shape: variants.circle({ c: vec2(128, 128), r: 64 }),
      shade: variants.gradient({ start: CYAN, end: MAGENTA }),
    },
    {
      shape: variants.box({ c: vec2(60, 200), half: vec2(40, 20) }),
      shade: variants.solid({ color: RED }),
    },
    {
      shape: variants.box({ c: vec2(200, 60), half: vec2(30, 30) }),
      shade: variants.gradient({ start: MAGENTA, end: CYAN }),
    },
  ];
  const one = await variants.onePass(drawings);
  const two = await variants.twoPass(drawings).image;
  await checkImageData(toImage(two), "snapshots/variants/kinds.png");
  expect(differing(one.values, two.values)).toBe(0);
});

test("a tile picks the component its pixels render", async () => {
  const drawings = [
    {
      shape: variants.circle({ c: vec2(128, 128), r: 64 }),
      shade: variants.solid({ color: CYAN }),
    },
  ];
  const { tiles, image } = variants.twoPass(drawings);
  const kept = (await tiles).values as Tile[];
  await checkImageData(tileImage(await tiles), "snapshots/variants/components.png");
  expect(kept.filter((tile) => tile.component === "Drawings")).toHaveLength(68);
  expect(kept.filter((tile) => tile.component === "Background")).toHaveLength(188);
  const one = await variants.onePass(drawings);
  expect(differing(one.values, (await image).values)).toBe(0);
});

test("a kernel captures plain values, copied at dispatch", async () => {
  const { width, height, values } = await variants.ramp(vec4(0.5, 0.25, 0, 1), 2);
  expect([width, height]).toEqual([4, 2]);
  expect(values[0]).toEqual({ x: 1, y: 0.5, z: 0, w: 2 });
  expect(values[1 * 4 + 3]).toEqual({ x: 4, y: 1.5, z: 0, w: 2 });
});
