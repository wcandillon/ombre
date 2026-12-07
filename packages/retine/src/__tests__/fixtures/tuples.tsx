// Tuples: a fixed number of items, held in place in what holds them. A closure
// captures one, a kernel captures some, a struct holds one, and a kernel
// returns one.

import {
  compute,
  f32,
  length,
  min,
  tuple,
  vec2,
  vec4,
  type Tuple,
  type u32,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

type Shape = (p: Vec2) => number;

interface Ring {
  radii: [number, number];
  center: Vec2;
}

/** The distance to the nearest of three points. */
export const nearest = ({ points }: { points: [Vec2, Vec2, Vec2] }): Shape => (p) => {
  "use gpu";
  let d = 1000;
  for (const point of points) {
    d = min(d, length(p - point));
  }
  return d;
};

export const read = (
  shape: Shape,
  weights: [number, number, number, number],
  rings: [Ring, Ring],
  colors: [Vec3, Vec3],
) =>
  compute([4, 1], (cell) => {
    "use gpu";
    const [inner, outer] = rings;
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
      sum += weights[i];
    }
    const [, second] = colors;
    return vec4(
      shape(vec2(cell.x, 0)),
      weights[cell.x],
      sum + inner.radii[1] + outer.center.y,
      second.z + colors[0].x,
    );
  });

/** A kernel that returns what it captured: read back as it was written. */
export const echo = (rings: [Ring, Ring]) =>
  compute([1, 1], () => {
    "use gpu";
    return rings;
  });

/** `Tuple<T, N>` is the tuple of `N` items, and `tuple` makes one on the GPU, without its type. */
export const made = (weights: Tuple<number, 4>) =>
  compute([1, 1], (cell) => {
    "use gpu";
    const pair = tuple(weights[0] + weights[3], cell.x + 2);
    const points = tuple(vec2(1, 2), vec2(3, 4));
    const ids: [u32, u32] = tuple(7, 8);
    pair[1] += points.length;
    return vec4(pair[0], pair[1], points[1].x, f32(ids[0] + ids[1]) + weights.length);
  });

/** One function for tuples of any length: compiled once per length. */
const total = <T extends readonly number[]>(items: T): number => {
  "use gpu";
  let sum = 0;
  for (const item of items) {
    sum += item;
  }
  return sum + items.length;
};

export const totals = (two: Tuple<number, 2>, three: Tuple<number, 3>) =>
  compute([1, 1], () => {
    "use gpu";
    return vec4(total(two), total(three), 0, 0);
  });
