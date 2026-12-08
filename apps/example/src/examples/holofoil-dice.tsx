// Forked from https://compute.toys/view/2751
//
// Holofoil Dice, by Jaenam: a port of https://www.shadertoy.com/view/tfGyzt.
// License: Creative Commons (CC BY-NC-SA 4.0).
//
// One pass. Each pixel marches its ray three times, once per channel, each
// march a little further into the die: the channels split like a hologram.

import {
  abs,
  compute,
  dot,
  exp,
  f32,
  floor,
  fract,
  length,
  max,
  min,
  sin,
  cos,
  smoothstep,
  step,
  u32,
  vec2,
  vec3,
  vec4,
  type RenderContext,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

/** `v` turned by `a`, as WGSL's `v * mat2x2f(c, s, -s, c)`. */
const rot = (v: Vec2, a: number) => {
  "use gpu";
  const c = cos(a);
  const s = sin(a);
  return vec2(v.x * c + v.y * s, v.y * c - v.x * s);
};

/**
 * PCG's hash. The original hashes a cell with `sin`, whose large arguments
 * each GPU computes a little differently: integers give the same bits on all.
 */
const pcg = (x: u32): u32 => {
  "use gpu";
  const state = x * 747796405 + 2891336453;
  const word = ((state >> ((state >> 28) + 4)) ^ state) * 277803737;
  return (word >> 22) ^ word;
};

/** A cell's bits. Its coordinates are whole: moved off 0, they are exact u32s. */
const cellHash = (p: Vec3) => {
  "use gpu";
  const q = p + 1048576;
  return pcg(u32(q.x) + pcg(u32(q.y) + pcg(u32(q.z))));
};

/** Two numbers in [0, 1) for a cell: 24 bits each, which an f32 holds exactly. */
const hash = (p: Vec3) => {
  "use gpu";
  return f32(cellHash(p) >> 8) / 16777216;
};

const hash2 = (p: Vec3) => {
  "use gpu";
  return f32(pcg(cellHash(p)) >> 8) / 16777216;
};

/** WGSL's `tanh`, which Rétine does not have. */
const tanh = (x: Vec3) => {
  "use gpu";
  return 1 - 2 / (exp(2 * x) + 1);
};

/** The light along the ray through `I`, for the channel `Z`: -1, 0 or 1. */
const march = (I: Vec2, r: Vec2, angle: number, Z: number) => {
  "use gpu";
  let col = 0;
  let d = 0;
  for (let i = 0; i < 80; i++) {
    let p = vec3(((I + I - r) / r.y) * d, d - 8);
    if (abs(p.x) > 5) {
      break;
    }
    const pxz = rot(p.xz, angle);
    p = vec3(pxz.x, p.y, pxz.y);
    const pxy = rot(p.xy, angle);
    p = vec3(pxy.x, pxy.y, p.z);

    // A dot of foil in each of the die's cells.
    const g = floor(p * 6);
    const f = fract(p * 6) - 0.5;
    const h = step(length(f), hash(g) * 0.3 + 0.1);
    const a = hash2(g) * 6.28;

    // The edges of the die, three times finer each time.
    let e = 1;
    let sc = 2;
    for (let j = 0; j < 3; j++) {
      const gg = abs(fract((p * sc) / 2) * 2 - 1);
      e = min(e, min(max(gg.x, gg.y), min(max(gg.y, gg.z), max(gg.x, gg.z))) / sc);
      sc *= 0.6;
    }

    const c = max(max(max(abs(p.x), abs(p.y)), abs(p.z)), dot(abs(p), vec3(0.577)) * 0.9) - 3;
    const s = 0.01 + 0.15 * abs(max(max(c, e - 0.1), abs(sin(c)) - 0.3) + Z * 0.02 - i / 130);
    d += s;

    const sf = smoothstep(0.02, 0.01, s);
    col += (1.6 / s) * (0.5 + 0.5 * sin(i * 0.3 + Z * 5) + sf * 4 * h * sin(a + i * 0.4 + Z * 5));
  }
  return col;
};

export const render = ({ time, width, height }: RenderContext) =>
  compute([width, height], (pixel) => {
    "use gpu";
    // From the bottom left, as in the original.
    const I = vec2(pixel.x, height - pixel.y - 1);
    const r = vec2(width, height);
    const angle = time / 2;
    let O = vec3(march(I, r, angle, -1), march(I, r, angle, 0), march(I, r, angle, 1));
    // compute.toys shows its screen in sRGB, and the original raised the
    // color to 2.2 to undo it: the playground shows the color as it is.
    return vec4(tanh((O * O) / 1e7), 1);
  });
