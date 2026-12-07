// Pond: water lilies on a pond in the rain. The water is a grid of heights
// that stays on the GPU from one frame to the next: each frame runs three
// steps of the wave equation, a pass each, every one reading the grid the last
// one wrote. Press on the water to make ripples.
//
// The picture is a fourth pass. The water is drawn in flat tones, like a
// print: calm water, the troughs of the ripples a shade darker, their crests a
// shade lighter, and a line of foam along the highest ones. Small waves stay
// under the tones, and the pond is calm between drops. The lilies bob on its
// slope.

import {
  abs,
  color,
  compute,
  dot,
  exp,
  floor,
  fract,
  length,
  max,
  mix,
  vec2,
  vec4,
  type Grid,
  type RenderContext,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

import { circle, fill, fold, next, petal, place, type Petal } from "./flowers";

// --- Parameters (edit me) -----------------------------------------------------

/** The grid of the simulation, 16:9: a cell is 4 units of the scene. */
const WIDTH = 480;
const HEIGHT = 270;
const CELL = 1080 / HEIGHT;
/** Steps of the simulation per frame. */
const STEPS = 3;
/** How fast a ripple spreads: the square of its speed, in cells a step. At most 0.5. */
const SPEED = 0.06;
/** How much of a ripple is left after a step. */
const DAMPING = 0.995;
/** A raindrop every this many seconds. */
const RAIN = 1.6;
/** Where the water turns into a trough, a crest, and foam: heights. */
const TROUGH = -0.05;
const CREST = 0.05;
const FOAM = 0.16;
/** Half the width of the line of foam, in units of the scene. */
const LINE = 2.5;
/** How far the slope of the water moves a lily, in units of the scene. */
const BOB = 60;

const WATER = color("#1f7fb4");
const DEEP = color("#16628f");
const CREST_COLOR = color("#4fb3dc");
const FOAM_COLOR = color("#d9f4ff");
const PAD = color("#1fa35b");
const VEIN = color("#13804a");
const PETAL = color("#fffaf2");
const BLUSH = color("#ff9ad5");
const HEART = color("#ffc200");

// --- The water ----------------------------------------------------------------

// A cell holds the height of the water now, and one step before.
let water: Grid<Vec2> | undefined;
let lastDrop = -1;

/**
 * One step of the wave equation. A drop at `drop` (in cells) adds a bump of
 * height `strength`; 0 adds nothing.
 */
const ripple = (state: Grid<Vec2>, drop: Vec2, strength: number) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const here = state.at(cell);
    const around =
      state.at(cell + vec2(1, 0)).x +
      state.at(cell - vec2(1, 0)).x +
      state.at(cell + vec2(0, 1)).x +
      state.at(cell - vec2(0, 1)).x;
    const d = length(cell - drop);
    const h = ((2 - 4 * SPEED) * here.x + SPEED * around - here.y) * DAMPING + strength * exp(-d * d * 0.015);
    return vec2(h, here.x);
  });

/** The height between the centers of the four nearest cells: the picture is larger than the grid. */
const heightAt = (state: Grid<Vec2>, at: Vec2) => {
  "use gpu";
  const q = at - 0.5;
  const i = floor(q);
  const f = fract(q);
  const top = mix(state.at(i).x, state.at(i + vec2(1, 0)).x, f.x);
  const bottom = mix(state.at(i + vec2(0, 1)).x, state.at(i + vec2(1, 1)).x, f.x);
  return mix(top, bottom, f.y);
};

// --- Lilies -------------------------------------------------------------------

interface Lily {
  at: Vec2;
  size: number;
  angle: number;
  /** 0 for a pad alone. */
  petals: number;
}

/** A pad: a disc with a notch cut in it, along x. */
const pad = (p: Vec2) => {
  "use gpu";
  const notch = max(dot(p, vec2(-0.26, 0.97)), dot(p, vec2(-0.26, -0.97)));
  return max(circle(p, vec2(0), 1), -notch);
};

/** A water lily over `dst`, at `p` in its frame: its shadow on the water, its pad, its flower. */
const lily = (dst: Vec3, p: Vec2, px: number, petals: number) => {
  "use gpu";
  let color = fill(dst, pad(p - vec2(0.08, 0.12)), px, mix(dst, DEEP.xyz, 0.5));
  color = fill(color, pad(p), px, PAD.xyz);
  color = fill(color, max(pad(p) + 0.08, -(pad(p) + 0.14)), px, VEIN.xyz);
  if (petals === 0) {
    return color;
  }
  // Two rings of petals, the inner one turned half a petal, and a heart.
  const shape: Petal = { at: 0.36, halfWidth: 0.16, halfLength: 0.34, soft: 0.02, point: 0.03 };
  const own = fold(p, petals, 0);
  const a = petal(own, shape);
  const b = petal(next(own, petals), shape);
  color = fill(color, a, px, PETAL.xyz);
  color = fill(color, b, px, PETAL.xyz);
  color = fill(color, max(a, b), px, BLUSH.xyz);
  const inner = fold(p, petals, 0.5);
  color = fill(color, petal(inner, { at: 0.24, halfWidth: 0.12, halfLength: 0.24, soft: 0.02, point: 0 }), px, BLUSH.xyz);
  return fill(color, circle(p, vec2(0), 0.1), px, HEART.xyz);
};

/** The picture: the water in flat tones, and the lilies on it. */
const show = (state: Grid<Vec2>, lilies: Lily[], width: number, height: number, scale: number) =>
  compute([width, height], (pixel) => {
    "use gpu";
    // In units of the scene, and in cells.
    const p = pixel / scale;
    const at = p / CELL;
    const h = heightAt(state, at);
    const slope = vec2(
      heightAt(state, at + vec2(1, 0)) - heightAt(state, at - vec2(1, 0)),
      heightAt(state, at + vec2(0, 1)) - heightAt(state, at - vec2(0, 1)),
    );
    // Flat tones: a trough is the water under a height, a crest the water
    // over one, and foam a line along a height. Their distances are in
    // pixels: across an edge, the height changes by `perPixel` a pixel.
    const perPixel = max((0.5 * length(slope)) / (CELL * scale), 1e-4);
    let dst = fill(WATER.xyz, (h - TROUGH) / perPixel, 1, DEEP.xyz);
    dst = fill(dst, (CREST - h) / perPixel, 1, CREST_COLOR.xyz);
    dst = fill(dst, abs(h - FOAM) / perPixel - LINE * scale, 1, FOAM_COLOR.xyz);
    for (const { at: center, size, angle, petals } of lilies) {
      if (length(p - center) < 1.3 * size) {
        // A lily rides the slope of the water under its center.
        const under = center / CELL;
        const tilt = vec2(
          state.at(under + vec2(2, 0)).x - state.at(under - vec2(2, 0)).x,
          state.at(under + vec2(0, 2)).x - state.at(under - vec2(0, 2)).x,
        );
        dst = lily(dst, place(p, center + BOB * tilt, size, angle), size * scale, petals);
      }
    }
    return vec4(dst, 1);
  });

// --- The CPU ------------------------------------------------------------------

export const render = ({ time, mouse, width, height, scale }: RenderContext) => {
  water ??= compute([WIDTH, HEIGHT], () => {
    "use gpu";
    return vec2(0);
  });
  // A raindrop now and then, somewhere: the same ones every time.
  const drop = Math.floor(time / RAIN);
  const rain = drop !== lastDrop;
  lastDrop = drop;
  const random = (i: number) => {
    const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const where = vec2(WIDTH * random(drop), HEIGHT * random(drop + 0.5));
  const pressed = vec2(mouse.x / CELL, mouse.y / CELL);
  for (let step = 0; step < STEPS; step++) {
    if (step === 0) {
      water = ripple(water, where, rain ? 0.4 : 0);
    } else if (step === 1) {
      water = ripple(water, pressed, mouse.down ? 0.12 : 0);
    } else {
      water = ripple(water, vec2(-100), 0);
    }
  }
  // The lilies drift slowly around where they grow.
  const lilies: Lily[] = [
    { at: vec2(380, 300), size: 170, angle: 0.4, petals: 9 },
    { at: vec2(620, 420), size: 110, angle: 2.2, petals: 0 },
    { at: vec2(1450, 330), size: 150, angle: -1.1, petals: 8 },
    { at: vec2(1240, 220), size: 95, angle: 1.9, petals: 0 },
    { at: vec2(980, 760), size: 190, angle: 2.8, petals: 10 },
    { at: vec2(1650, 820), size: 120, angle: -2.4, petals: 0 },
    { at: vec2(300, 830), size: 130, angle: -0.3, petals: 7 },
  ].map((lily, i) => ({
    ...lily,
    at: vec2(lily.at.x + 30 * Math.sin(0.2 * time + i), lily.at.y + 20 * Math.cos(0.15 * time + 2 * i)),
    angle: lily.angle + 0.04 * Math.sin(0.3 * time + i),
  }));
  return show(water, lilies, width, height, scale);
};
