import {
  compute,
  cos,
  max,
  min,
  mix,
  sin,
  u32,
  vec2,
  vec4,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

import {
  capsule,
  circle,
  coverage,
  fold,
  next,
  petal,
  place,
  polygon,
  smoothSubtract,
  smoothUnion,
  TAU,
  type Petal,
} from "../../example/src/examples/flowers";

// The flower of the home page: one of four, flat layers of a few discs,
// turning slowly, each ring at its own pace. The page picks which one. It is
// drawn on nothing: what it does not cover is transparent, and the page shows
// through, in light or dark mode.

const RED = vec4(0.941, 0.122, 0.145, 1);
const CRIMSON = vec4(0.706, 0.027, 0.035, 1);
const PINK = vec4(1, 0.408, 0.851, 1);
const MAGENTA = vec4(1, 0.2, 0.6, 1);
const TANGERINE = vec4(1, 0.416, 0, 1);
const ORANGE = vec4(1, 0.576, 0, 1);
const YELLOW = vec4(1, 0.761, 0, 1);
const BLUE = vec4(0.039, 0.361, 1, 1);
const NAVY = vec4(0.051, 0.31, 0.863, 1);
const AZURE = vec4(0.22, 0.576, 1, 1);
const SKY = vec4(0.447, 0.737, 0.98, 1);

/** How many flowers the page can pick from. */
export const FLOWERS = 4;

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

/** A disc of radius `at`, with a ring of lobes on its edge. */
const scallop = (
  p: Vec2,
  count: number,
  turn: number,
  at: number,
  radius: number,
) => {
  "use gpu";
  return min(
    circle(p, vec2(0), at),
    circle(fold(p, count, turn), vec2(0, at), radius),
  );
};

/** `p` turned by `angle`. */
const turned = (p: Vec2, angle: number) => {
  "use gpu";
  return place(p, vec2(0), 1, angle);
};

/** Three rings of twelve petals, around a heart, a star and a ring of seeds. */
const dahlia = (p: Vec2, px: number, slow: number) => {
  "use gpu";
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
};

/** Six discs that touch, a star in the gaps they leave, and a hollowed heart. */
const blossom = (p: Vec2, px: number, slow: number) => {
  "use gpu";
  // The discs, the star and the heart turn together; the eye the other way.
  const q = turned(p, (TAU * slow) / 6);
  const own = fold(q, 6, 0);
  let dst = paint(vec4(0), circle(own, vec2(0, 2 / 3), 1 / 3), px, PINK);
  const star = fold(q, 6, 0.5);
  const point: Petal = {
    at: 0,
    halfWidth: 0.12,
    halfLength: 0.5774,
    soft: 0,
    point: 0,
  };
  dst = paint(
    dst,
    min(petal(star, point), petal(next(star, 6), point)),
    px,
    MAGENTA,
  );
  const heart = polygon(q, 6, 0, 0.265) - 0.11;
  dst = paint(
    dst,
    smoothSubtract(heart, circle(own, vec2(0, 1.363), 1), 0.03),
    px,
    YELLOW,
  );
  // An eye and six rays: what they share is darker.
  const eye = circle(p, vec2(0), 0.18);
  const rays = petal(fold(p, 6, -2 * slow), {
    at: 0,
    halfWidth: 0.05,
    halfLength: 0.33,
    soft: 0.03,
    point: 0,
  });
  dst = paint(dst, min(eye, rays), px, ORANGE);
  return paint(dst, max(eye, rays), px, TANGERINE);
};

/** Two rings of long petals drawn out into tips, a scalloped disc, and eight stamens. */
const lotus = (p: Vec2, px: number, slow: number) => {
  "use gpu";
  const outer = ring(p, 8, slow, {
    at: 0.5,
    halfWidth: 0.24,
    halfLength: 0.42,
    soft: 0,
    point: 0.08,
  });
  let dst = paint(vec4(0), outer.x, px, BLUE);
  dst = paint(dst, outer.y, px, NAVY);
  const inner = ring(p, 8, -slow, {
    at: 0.42,
    halfWidth: 0.19,
    halfLength: 0.3,
    soft: 0.05,
    point: 0.03,
  });
  dst = paint(dst, inner.x, px, AZURE);
  dst = paint(dst, scallop(p, 8, -slow, 0.31, 0.13), px, SKY);
  dst = paint(dst, circle(p, vec2(0), 0.13), px, NAVY);
  // A stamen: a thin stem that swells into the disc at its end.
  const own = fold(p, 8, 2 * slow);
  const stem = capsule(own, vec2(0), vec2(0, 0.29), 0.02);
  return paint(
    dst,
    smoothUnion(stem, circle(own, vec2(0, 0.29), 0.042), 0.06),
    px,
    BLUE,
  );
};

/** Scallops all the way in: sixteen lobes, eight two-lobed petals split by thin cuts, and a scalloped ring. */
const marigold = (p: Vec2, px: number, slow: number) => {
  "use gpu";
  // The lobes and the petals turn together; the ring and the heart the other way.
  const q = turned(p, (TAU * slow) / 8);
  let dst = paint(vec4(0), scallop(q, 16, 0, 0.8, 0.2), px, TANGERINE);
  const own = fold(q, 8, 0.5);
  const body = min(
    circle(q, vec2(0), 0.62),
    circle(own, 0.62 * vec2(sin(0.18), cos(0.18)), 0.155),
  );
  const edge = vec2(sin(TAU / 16), cos(TAU / 16));
  dst = paint(
    dst,
    smoothSubtract(body, capsule(own, 0.38 * edge, edge, 0.012), 0.04),
    px,
    ORANGE,
  );
  const h = turned(p, (-TAU * slow) / 8);
  const hole = scallop(h, 16, 0, 0.27, 0.065);
  dst = paint(dst, max(scallop(h, 16, 0.5, 0.42, 0.085), -hole), px, YELLOW);
  dst = paint(
    dst,
    capsule(fold(h, 8, 0), vec2(0, 0.105), vec2(0, 0.2), 0.011),
    px,
    TANGERINE,
  );
  dst = paint(
    dst,
    capsule(fold(h, 8, 0.5), vec2(0, 0.075), vec2(0, 0.12), 0.028),
    px,
    YELLOW,
  );
  return paint(dst, circle(p, vec2(0), 0.03), px, TANGERINE);
};

/** What the page gives: the frame, and which flower, from 0 to FLOWERS - 1. */
export interface HeroContext extends RenderContext {
  flower: number;
}

export const render = ({ time, width, height, flower }: HeroContext) =>
  compute([width, height], (pixel) => {
    "use gpu";
    // The flower fills the square: it reaches 1 at its edge.
    const size = 0.47 * min(width, height);
    const p = place(pixel, vec2(width, height) * 0.5, size, 0);
    const slow = time / 12;
    switch (u32(flower)) {
      case 0:
        return dahlia(p, size, slow);
      case 1:
        return blossom(p, size, slow);
      case 2:
        return lotus(p, size, slow);
      default:
        return marigold(p, size, slow);
    }
  });
