import { stats, vec2, vec4 } from "..";

import { checkImageData } from "./setup/PngUtils";
import { differing, load, tileImage, toImage, type Tile } from "./setup/Programs";

const CYAN = vec4(0, 1, 1, 1);
const MAGENTA = vec4(1, 0, 1, 1);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let scene: any;

beforeAll(async () => {
  ({ program: scene } = await load("src/__tests__/fixtures/scene.tsx"));
});

/** `n` circles scattered over the picture. */
const scatter = (n: number, radius: (i: number) => number) =>
  Array.from({ length: n }, (_, i) => ({
    shape: scene.circle({ c: vec2((i * 37) % 256, (i * 91) % 256), r: radius(i) }),
    shade: scene.gradient({ start: i % 2 ? MAGENTA : CYAN, end: i % 2 ? CYAN : MAGENTA }),
  }));

describe("one circle", () => {
  test("in one pass", async () => {
    const image = await scene.onePass(scene.drawings);
    await checkImageData(toImage(image), "snapshots/scene/circle.png");
  });

  test("in two passes: the same picture", async () => {
    const image = await scene.twoPass(scene.drawings).image;
    await checkImageData(toImage(image), "snapshots/scene/circle.png");
    const one = await scene.onePass(scene.drawings);
    expect(differing(one.values, image.values)).toBe(0);
  });

  test("a tile keeps the circle if it can touch it", async () => {
    const tiles = await scene.twoPass(scene.drawings).tiles;
    await checkImageData(tileImage(tiles), "snapshots/scene/circle-tiles.png");
    const kept = (tiles.values as Tile[]).filter((tile) => tile.props.drawings!.length === 1);
    expect(tiles.values).toHaveLength(256);
    expect(kept).toHaveLength(68);
  });
});

describe("sixty circles", () => {
  const sixty = () => scatter(60, (i) => 3 + (i % 9));

  test("in two passes: the same picture as in one", async () => {
    const one = await scene.onePass(sixty());
    const two = await scene.twoPass(sixty()).image;
    await checkImageData(toImage(one), "snapshots/scene/sixty.png");
    await checkImageData(toImage(two), "snapshots/scene/sixty.png");
    expect(differing(one.values, two.values)).toBe(0);
  });

  test("a pixel loops over about one drawing, not sixty", async () => {
    const tiles = await scene.twoPass(sixty()).tiles;
    await checkImageData(tileImage(tiles), "snapshots/scene/sixty-tiles.png");
    const lists = (tiles.values as Tile[]).map((tile) => tile.props.drawings!.length);
    const mean = lists.reduce((sum, count) => sum + count, 0) / lists.length;
    expect(mean).toBeLessThan(1.5);
    expect(Math.max(...lists)).toBeLessThanOrEqual(4);
  });
});

test("a new scene compiles nothing", async () => {
  await scene.twoPass(scene.drawings).image;
  await scene.onePass(scene.drawings);
  const before = stats.modules;
  await scene.twoPass(scatter(200, () => 4)).image;
  await scene.onePass(scatter(5, () => 30));
  expect(stats.modules).toBe(before);
});

describe("buffers", () => {
  test("a pass that runs again creates one: its grid", async () => {
    await scene.onePass(scatter(5, () => 30));
    const before = stats.buffers;
    for (let i = 0; i < 4; i++) {
      await scene.onePass(scatter(5, (j) => 10 + i + j));
    }
    // The scene is written again, in the buffer the pass keeps.
    expect(stats.buffers - before).toBeLessThanOrEqual(4);
    // A longer scene needs a longer buffer.
    await scene.onePass(scatter(6, () => 30));
    expect(stats.buffers - before).toBeLessThanOrEqual(6);
  });

  test("two passes create three: their grids, and the scene the second reads", async () => {
    await scene.twoPass(scatter(5, () => 30)).image;
    const before = stats.buffers;
    for (let i = 0; i < 4; i++) {
      await scene.twoPass(scatter(5, (j) => 10 + i + j)).image;
    }
    expect(stats.buffers - before).toBeLessThanOrEqual(12);
  });

  test("a grid reads the scene it was computed from, whatever its pass uploaded since", async () => {
    const a = scatter(60, (i) => 3 + (i % 9));
    const b = scatter(60, (i) => 12 - (i % 9));
    // Both tile passes run before either pixel pass.
    const [imageA, imageB] = await Promise.all([scene.slowTwoPass(a), scene.slowTwoPass(b)]);
    expect(differing((await scene.onePass(a)).values, imageA.values)).toBe(0);
    expect(differing((await scene.onePass(b)).values, imageB.values)).toBe(0);
    expect(differing(imageA.values, imageB.values)).toBeGreaterThan(0);
  });
});

test("a tile list is full at 16 drawings: the rest is dropped", async () => {
  const dense = scatter(400, (i) => 2 + (i % 4));
  const one = await scene.onePass(dense);
  const { tiles, image } = scene.twoPass(dense);
  await checkImageData(toImage(one), "snapshots/scene/dense.png");
  const lists = ((await tiles).values as Tile[]).map((tile) => tile.props.drawings!.length);
  expect(Math.max(...lists)).toBe(16);
  // Where a tile needed more than 16, its pixels miss drawings.
  expect(differing(one.values, (await image).values)).toBeGreaterThan(0);
});

test("a List type of 64 keeps every drawing the dense scene needs", async () => {
  const dense = scatter(400, (i) => 2 + (i % 4));
  const one = await scene.onePass(dense);
  const { tiles, image } = scene.wideTwoPass(dense);
  const lists = ((await tiles).values as Tile[]).map((tile) => tile.props.drawings!.length);
  expect(Math.max(...lists)).toBeGreaterThan(16);
  expect(Math.max(...lists)).toBeLessThan(64);
  expect(differing(one.values, (await image).values)).toBe(0);
});
