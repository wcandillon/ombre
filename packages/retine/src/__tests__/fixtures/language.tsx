// The language beyond the basics: objects made on the GPU, integers, indexing,
// a lazy `? :`, switch, do...while, and searching a list.

import {
  compute,
  f32,
  i32,
  length,
  u32,
  vec2,
  vec4,
  type Vec2,
} from "@wcandillon/retine";

// --- Objects ------------------------------------------------------------------

interface Hit {
  dist: number;
  material: number;
}

type Solid = (p: Vec2) => Hit;

export const disc = ({ c, r, material }: { c: Vec2; r: number; material: number }): Solid => (p) => {
  "use gpu";
  return { dist: length(p - c) - r, material };
};

/** The nearer of two hits: a struct chosen by `? :`. */
const nearer = (a: Hit, b: Hit) => {
  "use gpu";
  return a.dist < b.dist ? a : b;
};

export const objects = (a: Solid, b: Solid) =>
  compute([3, 1], (cell) => {
    "use gpu";
    const p = vec2(cell.x * 2, 0);
    const { dist, material } = nearer(a(p), b(p));
    const shifted = { dist: dist + 1, material: material * 10 };
    return vec4(dist, material, shifted.dist, shifted.material);
  });

/** A pass that computes structs, read back on the CPU. */
export const hits = () =>
  compute([2, 1], (cell): Hit => {
    "use gpu";
    return { dist: cell.x, material: 7 };
  });

// --- Integers and indexing ------------------------------------------------------

/** PCG's hash, on u32: wraps, shifts and xors. */
const hash = (x: u32): u32 => {
  "use gpu";
  const state = x * 747796405 + 2891336453;
  const word = ((state >> ((state >> 28) + 4)) ^ state) * 277803737;
  return (word >> 22) ^ word;
};

export const integers = (values: number[]) =>
  compute([4, 1], (cell) => {
    "use gpu";
    const i = u32(cell.x);
    // Lists are indexed by integers, and by numbers.
    const kept = values.filter((v) => v > 2);
    let sum: u32 = 0;
    for (let k: u32 = 0; k < 4; k++) {
      sum += k & 1;
    }
    const signed = i32(cell.x) - 2;
    return vec4(
      f32(hash(i) % 1000),
      values[i] + kept[0] * 100,
      f32(sum | 4),
      f32(signed * 3 + (~signed & 1)),
    );
  });

// --- Control flow ---------------------------------------------------------------

const expensive = (x: number) => {
  "use gpu";
  let total = 0;
  for (let k = 0; k < 8; k++) {
    total += x;
  }
  return total;
};

export const flow = () =>
  compute([4, 1], (cell) => {
    "use gpu";
    // Only the side that is chosen is computed.
    const lazy = cell.x > 1 ? expensive(cell.x) : -1;
    let named = 0;
    switch (cell.x) {
      case 0:
        named = 10;
        break;
      case 1:
      case 2:
        named = 20;
        break;
      default:
        named = 30;
    }
    let steps = 0;
    do {
      steps += 1;
    } while (steps < cell.x);
    let bits = 0;
    switch (u32(cell.x)) {
      case 3:
        bits = 1;
        break;
      default:
        bits = 2;
    }
    return vec4(lazy, named, steps, bits);
  });

export const searches = (values: number[], pair: [number, number]) =>
  compute([1, 1], () => {
    "use gpu";
    const any = values.some((v) => v > 4);
    const all = values.every((v) => v > 0);
    const at = values.findIndex((v) => v === 3);
    const total = values.reduce((acc, v) => acc + v, 0);
    const tupleTotal = pair.reduce((acc, v) => acc + v, 0);
    return vec4(any && all ? 1 : 0, at, total, tupleTotal);
  });
