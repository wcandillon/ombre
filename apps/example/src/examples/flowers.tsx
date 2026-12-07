import {
  abs,
  atan2,
  clamp,
  cos,
  dot,
  exp,
  length,
  log,
  max,
  min,
  mix,
  round,
  saturate,
  sin,
  step,
  tan,
  vec2,
  vec4,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

// What the flower examples share: distances to a few shapes, the operators
// that combine them, the frames flowers are drawn in, and the page of four
// cards. Every flower is made of these. Rétine has no imports yet: the
// playground pastes this module into a program that imports it.
//
// Only plain functions here. A closure made here would be one more kind of
// its type in every program.

export const TAU = 2 * Math.PI;

// --- Drawing ------------------------------------------------------------------

/**
 * How much of a pixel a shape covers, from its distance `d` in a frame where
 * a unit is `px` pixels: a ramp one pixel wide.
 */
export const coverage = (d: number, px: number) => {
  "use gpu";
  return saturate(0.5 - d * px);
};

/** A shape over `dst`, in a flat color. */
export const fill = (dst: Vec3, d: number, px: number, color: Vec3) => {
  "use gpu";
  return mix(dst, color, coverage(d, px));
};

// --- Shapes: distances, negative inside ---------------------------------------

export const circle = (p: Vec2, center: Vec2, radius: number) => {
  "use gpu";
  return length(p - center) - radius;
};

/** Every point within `radius` of the segment from `a` to `b`. */
export const capsule = (p: Vec2, a: Vec2, b: Vec2, radius: number) => {
  "use gpu";
  const pa = p - a;
  const ba = b - a;
  const h = clamp(dot(pa, ba) / dot(ba, ba), 0, 1);
  return length(pa - ba * h) - radius;
};

export const roundedRect = (p: Vec2, half: Vec2, radius: number) => {
  "use gpu";
  const q = abs(p) - half + radius;
  return length(max(q, vec2(0))) + min(max(q.x, q.y), 0) - radius;
};

/**
 * A regular polygon of `sides`, by its apothem: from its center to a side.
 * It is one side, repeated: past the side's end the distance is taken to the
 * corner, so that it is exact outside.
 */
export const polygon = (p: Vec2, sides: number, turn: number, apothem: number) => {
  "use gpu";
  const q = fold(p, sides, turn) - apothem * vec2(tan(0.5 * (TAU / sides)), 1);
  return length(max(q, vec2(0))) + min(q.y, 0);
};

// --- Operators ----------------------------------------------------------------

// The plain ones are `min` and `max`. The smooth ones blend over `k`: the
// larger, the rounder; at 0, they are the plain ones.

export const smoothUnion = (a: number, b: number, k: number) => {
  "use gpu";
  const kc = max(k, 1e-4);
  const h = clamp(0.5 + (0.5 * (a - b)) / kc, 0, 1);
  return mix(a, b, h) - kc * h * (1 - h);
};

export const smoothIntersect = (a: number, b: number, k: number) => {
  "use gpu";
  const kc = max(k, 1e-4);
  const h = clamp(0.5 - (0.5 * (a - b)) / kc, 0, 1);
  return mix(a, b, h) + kc * h * (1 - h);
};

/** `a`, less `b`. */
export const smoothSubtract = (a: number, b: number, k: number) => {
  "use gpu";
  return smoothIntersect(a, -b, k);
};

// --- Frames -------------------------------------------------------------------

/**
 * The frame a flower is drawn in: turned by `angle` around `center`, where it
 * reaches 1 at `size` units of the scene.
 */
export const place = (p: Vec2, center: Vec2, size: number, angle: number) => {
  "use gpu";
  const c = cos(angle);
  const s = sin(angle);
  const d = (p - center) / size;
  return vec2(c * d.x + s * d.y, c * d.y - s * d.x);
};

/**
 * A ring of `count` copies of a shape is one copy, in a folded plane: the
 * frame of the copy nearest to the point, where y runs from the center out
 * along the copy's axis and x across it. The shapes are symmetric about their
 * axes, so the frame also folds onto x ≥ 0. `turn` turns the ring, in
 * copies: at 0 a copy points up, at 0.5 a gap does. A fold keeps lengths.
 */
export const fold = (p: Vec2, count: number, turn: number) => {
  "use gpu";
  const slice = TAU / count;
  const a = atan2(p.x, -p.y) / slice - turn;
  const b = abs(a - round(a)) * slice;
  return length(p) * vec2(sin(b), cos(b));
};

/** From a copy's frame to the frame of the next copy around. */
export const next = (p: Vec2, count: number) => {
  "use gpu";
  const c = cos(TAU / count);
  const s = sin(TAU / count);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
};

// --- Petals -------------------------------------------------------------------

/**
 * A lens: what two discs share. Its axis is y: it is widest at `at` along
 * it, and pointed at both ends, or round with `soft`. As wide as it is long,
 * it is a disc.
 */
export const lens = (p: Vec2, at: number, halfWidth: number, halfLength: number, soft: number) => {
  "use gpu";
  // The radius of the two discs, and how far their centers sit on each side
  // of the axis.
  const radius = 0.5 * ((halfLength * halfLength) / halfWidth + halfWidth);
  const off = radius - halfWidth;
  const a = circle(p, vec2(-off, at), radius);
  const b = circle(p, vec2(off, at), radius);
  return soft > 0 ? smoothIntersect(a, b, soft) : max(a, b);
};

/** A petal: a lens, and with `point`, a narrower tip drawn that far out of its end. */
export interface Petal {
  at: number;
  halfWidth: number;
  halfLength: number;
  soft: number;
  point: number;
}

export const petal = (p: Vec2, { at, halfWidth, halfLength, soft, point }: Petal) => {
  "use gpu";
  const body = lens(p, at, halfWidth, halfLength, soft);
  if (point <= 0) {
    return body;
  }
  const tip = lens(p, at, 0.6 * halfWidth, halfLength + point, 0);
  return smoothUnion(body, tip, 0.5 * halfWidth);
};

// --- Melting ------------------------------------------------------------------

/**
 * A smooth union of any number of shapes, -k log(Σ exp(-d / k)). A chain of
 * smooth unions of two depends on their order, and creases where three shapes
 * blend at once; this one gives the same distance in any order. Shapes are
 * added one at a time, and the sum is kept relative to the nearest so far,
 * `low`, so that it never runs out of float far from them.
 */
export interface Melt {
  low: number;
  weight: number;
}

/** Adds a shape at distance `d`. It changes `melt`, which is passed by reference. */
export const meltAdd = (melt: Melt, d: number, k: number) => {
  "use gpu";
  if (d < melt.low) {
    melt.weight *= exp(-(melt.low - d) / k);
    melt.low = d;
  }
  melt.weight += exp(-(d - melt.low) / k);
};

export const meltEnd = (melt: Melt, k: number) => {
  "use gpu";
  return melt.low - k * log(melt.weight);
};

/** A flower in one piece: a heart, and a ring of `count` lenses melted into it. */
export interface Blob {
  count: number;
  turn: number;
  at: number;
  halfWidth: number;
  halfLength: number;
  soft: number;
  /** The radius of the heart. */
  heart: number;
  /** How far apart two shapes start to melt into each other. */
  melt: number;
}

/**
 * The distance to a blob. Around a ring, a petal only melts into its two
 * neighbors: in its folded frame, they are the next copy and that copy's
 * mirror image.
 */
export const blob = (p: Vec2, b: Blob) => {
  "use gpu";
  const own = fold(p, b.count, b.turn);
  const melt: Melt = { low: 1e10, weight: 0 };
  meltAdd(melt, circle(p, vec2(0), b.heart), b.melt);
  meltAdd(melt, lens(own, b.at, b.halfWidth, b.halfLength, b.soft), b.melt);
  meltAdd(melt, lens(next(own, b.count), b.at, b.halfWidth, b.halfLength, b.soft), b.melt);
  meltAdd(melt, lens(next(vec2(-own.x, own.y), b.count), b.at, b.halfWidth, b.halfLength, b.soft), b.melt);
  return meltEnd(melt, b.melt);
};

// --- The page: four cards, a flower on each -----------------------------------

// In units of the scene, a picture 1080 high.
const MARGIN = 40;
const GAP = 27;
const CORNER = 24;

/** The side of a card, in units of the scene: four of them make a square. Runs on the CPU. */
export const cardSide = (width: number, height: number, scale: number) =>
  0.5 * (Math.min(width, height) / scale - 2 * MARGIN - GAP);

export interface Card {
  /** 0 and 1 on top, 2 and 3 below. */
  index: number;
  center: Vec2;
  /** 1 for the cards on a diagonal, -1 for the two others: they turn opposite ways. */
  spin: number;
}

/** The card under `p`, in units of the scene, of a 2 × 2 grid around `middle`. */
export const cardAt = (p: Vec2, middle: Vec2, side: number): Card => {
  "use gpu";
  const cell = step(middle, p);
  return {
    index: cell.x + 2 * cell.y,
    center: middle + (cell - 0.5) * (side + GAP),
    spin: 1 - 2 * abs(cell.x - cell.y),
  };
};

/** A card on the page: a rounded square, with the picture `bed` as its color. */
export const onCard = (page: Vec3, bed: Vec3, p: Vec2, card: Card, side: number, scale: number) => {
  "use gpu";
  const d = roundedRect(p - card.center, vec2(0.5 * side), CORNER);
  return vec4(mix(page, bed, coverage(d, scale)), 1);
};
