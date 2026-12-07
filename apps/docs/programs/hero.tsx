import {
  compute,
  max,
  min,
  mix,
  vec2,
  vec4,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

import {
  circle,
  coverage,
  fold,
  next,
  petal,
  place,
  smoothUnion,
  type Petal,
} from "../../example/src/examples/flowers";

// The flower of the home page: flat layers of a few discs, turning slowly,
// each ring at its own pace. It is drawn on nothing: what it does not cover
// is transparent, and the page shows through, in light or dark mode.

const RED = vec4(0.941, 0.122, 0.145, 1);
const CRIMSON = vec4(0.706, 0.027, 0.035, 1);
const PINK = vec4(1, 0.408, 0.851, 1);
const MAGENTA = vec4(1, 0.2, 0.6, 1);
const ORANGE = vec4(1, 0.576, 0, 1);
const YELLOW = vec4(1, 0.761, 0, 1);

/** A shape over `dst`, in an opaque color: `dst` is premultiplied. */
const paint = (dst: Vec4, d: number, px: number, color: Vec4) => {
  "use gpu";
  return mix(dst, color, coverage(d, px));
};

/** A ring of `count` petals, turned by `turn` petals: their union, and where two overlap. */
const ring = (p: Vec2, count: number, turn: number, shape: Petal) => {
  "use gpu";
  const own = fold(p, count, turn);
  const a = petal(own, shape);
  const b = petal(next(own, count), shape);
  return vec2(min(a, b), max(a, b));
};

export const render = ({ time, width, height }: RenderContext) =>
  compute([width, height], (pixel) => {
    "use gpu";
    // The flower fills the square: it reaches 1 at its edge.
    const size = 0.47 * min(width, height);
    const p = place(pixel, vec2(width, height) * 0.5, size, 0);
    const px = size;
    const slow = time / 12;
    let dst = vec4(0);
    const outer = ring(p, 12, slow, {
      at: 0.66,
      halfWidth: 0.22,
      halfLength: 0.34,
      soft: 0,
      point: 0.03,
    });
    dst = paint(dst, outer.x, px, PINK);
    dst = paint(dst, outer.y, px, MAGENTA);
    const middle = ring(p, 12, 0.5 - 1.5 * slow, {
      at: 0.5,
      halfWidth: 0.18,
      halfLength: 0.26,
      soft: 0,
      point: 0.03,
    });
    dst = paint(dst, middle.x, px, RED);
    dst = paint(dst, middle.y, px, CRIMSON);
    const inner = ring(p, 12, 2 * slow, {
      at: 0.36,
      halfWidth: 0.13,
      halfLength: 0.17,
      soft: 0.02,
      point: 0,
    });
    dst = paint(dst, inner.x, px, ORANGE);
    // The heart: a disc, a star webbed between its rays, and a ring of seeds.
    dst = paint(dst, circle(p, vec2(0), 0.25), px, YELLOW);
    const rays = fold(p, 12, -slow);
    const ray: Petal = {
      at: 0,
      halfWidth: 0.03,
      halfLength: 0.22,
      soft: 0,
      point: 0,
    };
    dst = paint(
      dst,
      smoothUnion(petal(rays, ray), petal(next(rays, 12), ray), 0.04),
      px,
      ORANGE,
    );
    dst = paint(
      dst,
      circle(fold(p, 12, 0.5 - slow), vec2(0, 0.155), 0.022),
      px,
      RED,
    );
    return paint(dst, circle(p, vec2(0), 0.06), px, CRIMSON);
  });
