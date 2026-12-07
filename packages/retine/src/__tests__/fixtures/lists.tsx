// map, filter and reduce, where nothing can be allocated. A tuple maps to a
// tuple of its length, and filters to at most as many items, held in place.
// An array filters to a view of its buffer, as many indices as its List type
// holds, and a view maps to that many items.

import { compute, length, vec4, type List, type Vec2 } from "@wcandillon/retine";

interface Ball {
  center: Vec2;
  radius: number;
}

/** A tuple, mapped: a tuple of the same length. */
export const moved = (points: [Vec2, Vec2, Vec2], by: number) =>
  compute([3, 1], (cell) => {
    "use gpu";
    const shifted = points.map((p, i) => p * by + i);
    return shifted[cell.x];
  });

/** A tuple, filtered: the items that are kept, and how many. */
export const near = (points: [Vec2, Vec2, Vec2, Vec2], radius: number) =>
  compute([1, 1], () => {
    "use gpu";
    return points.filter((p) => length(p) < radius);
  });

/** filter, then map, then reduce: each keeps a size known when compiling. */
export const total = (radii: [number, number, number, number]) =>
  compute([1, 1], () => {
    "use gpu";
    const big = radii.filter((r) => r > 1);
    const doubled = big.map((r) => r * 2);
    return vec4(
      doubled.reduce((sum, r) => sum + r, 0),
      big.length,
      doubled[0],
      0,
    );
  });

/** An array, filtered into a List of 2: a view of at most two indices. */
export const smallest = (balls: Ball[]) =>
  compute([1, 1], () => {
    "use gpu";
    const small: List<Ball, 2> = balls.filter((ball) => ball.radius < 10);
    return small.map((ball) => ball.center);
  });
