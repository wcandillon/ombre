import {
  abs,
  color,
  compute,
  length,
  max,
  min,
  vec2,
  vec4,
  type Color,
  type RenderContext,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

import { capsule, circle, fill, fold, lens, next, petal, place, smoothUnion, type Petal } from "./flowers";

// Garden: flowers and leaves, large and overlapping, drawn back to front. A
// plant is a closure: a function that draws itself in its own frame, made on
// the CPU with its colors and its proportions. Four functions make four kinds
// of plants, and the garden is an array of them.
//
// WGSL has no function pointers. A plant crosses to the GPU as its kind and
// what it captured, and calling it is a switch on its kind: see the tabs
// below the picture. A new plant is new data; a new kind of plant is a new
// shader.

// --- Parameters (edit me) -----------------------------------------------------

/** How fast the plants turn, in radians per second. */
const SPIN = 0.05;

const GROUND: Color = "#ffc200";

// --- Plants -------------------------------------------------------------------

/**
 * A plant draws itself over `dst`, at `p` in its own frame, where it reaches
 * 1 from its center. A unit is `px` pixels.
 */
type Plant = (dst: Vec3, p: Vec2, px: number) => Vec3;

/** A disc of radius `at`, and a ring of `count` round lobes on its edge. */
const lobes = (p: Vec2, count: number, turn: number, at: number, radius: number) => {
  "use gpu";
  return min(circle(p, vec2(0), at), circle(fold(p, count, turn), vec2(0, at), radius));
};

/** `rays` thin lenses through the center, each webbed to the next. */
const webbed = (p: Vec2, rays: number, halfWidth: number, halfLength: number) => {
  "use gpu";
  const own = fold(p, rays, 0);
  return smoothUnion(lens(own, 0, halfWidth, halfLength, 0), lens(next(own, rays), 0, halfWidth, halfLength, 0), 0.1);
};

/** A ring of petals, darker where two of them overlap, around a heart. */
const daisy =
  ({ count, shape, body, overlap, heart }: { count: number; shape: Petal; body: Vec4; overlap: Vec4; heart: Vec4 }): Plant =>
  (dst, p, px) => {
    "use gpu";
    // In a petal's folded frame, the ring is the petal and the next one.
    const own = fold(p, count, 0);
    const a = petal(own, shape);
    const b = petal(next(own, count), shape);
    let color = fill(dst, min(a, b), px, body.xyz);
    color = fill(color, max(a, b), px, overlap.xyz);
    color = fill(color, circle(p, vec2(0), 0.24), px, heart.xyz);
    return fill(color, circle(p, vec2(0), 0.09), px, overlap.xyz);
  };

/** Scallops in scallops: two rings of round lobes, and a heart. */
const rosette =
  ({ count, outer, inner, heart }: { count: number; outer: Vec4; inner: Vec4; heart: Vec4 }): Plant =>
  (dst, p, px) => {
    "use gpu";
    let color = fill(dst, lobes(p, count, 0, 0.76, 0.24), px, outer.xyz);
    color = fill(color, lobes(p, count, 0.5, 0.5, 0.17), px, inner.xyz);
    color = fill(color, circle(p, vec2(0), 0.27), px, heart.xyz);
    return fill(color, circle(fold(p, count, 0), vec2(0, 0.17), 0.045), px, outer.xyz);
  };

/** Long rays webbed into a star, a smaller star inside, and a heart. */
const star =
  ({ rays, body, inner, heart }: { rays: number; body: Vec4; inner: Vec4; heart: Vec4 }): Plant =>
  (dst, p, px) => {
    "use gpu";
    let color = fill(dst, webbed(p, rays, 0.2, 1), px, body.xyz);
    color = fill(color, webbed(p, rays, 0.12, 0.6), px, inner.xyz);
    return fill(color, circle(p, vec2(0), 0.16), px, heart.xyz);
  };

/** A leaf from its stem at the center to its tip at 1, with a vein and three pairs of side veins. */
const leaf =
  ({ body, vein }: { body: Vec4; vein: Vec4 }): Plant =>
  (dst, p, px) => {
    "use gpu";
    let color = fill(dst, lens(p, 0.5, 0.3, 0.5, 0.02), px, body.xyz);
    // The side veins are symmetric: they are drawn on one side, x ≥ 0.
    const side = vec2(abs(p.x), p.y);
    let veins = capsule(p, vec2(0, 0.04), vec2(0, 0.9), 0.014);
    veins = min(veins, capsule(side, vec2(0, 0.22), vec2(0.17, 0.42), 0.011));
    veins = min(veins, capsule(side, vec2(0, 0.42), vec2(0.19, 0.62), 0.011));
    veins = min(veins, capsule(side, vec2(0, 0.62), vec2(0.12, 0.78), 0.011));
    return fill(color, veins, px, vein.xyz);
  };

// --- The garden ---------------------------------------------------------------

/** A plant in the garden: where it stands, how large, and how it is turned. */
interface Planted {
  at: Vec2;
  size: number;
  angle: number;
  plant: Plant;
}

export const render = ({ time, width, height, scale }: RenderContext) => {
  const c = (hex: Color) => color(hex);
  const green = leaf({ body: c("#008856"), vein: c("#006b43") });
  const marigold = rosette({ count: 12, outer: c("#ff6a00"), inner: c("#ff9300"), heart: c("#ffc200") });
  const peony = rosette({ count: 9, outer: c("#ff68d9"), inner: c("#ff3399"), heart: c("#ffc200") });
  const dahlia = daisy({
    count: 8,
    shape: { at: 0.6, halfWidth: 0.3, halfLength: 0.4, soft: 0, point: 0.04 },
    body: c("#f01f25"),
    overlap: c("#b40709"),
    heart: c("#ffc200"),
  });
  const cornflower = daisy({
    count: 7,
    shape: { at: 0.58, halfWidth: 0.26, halfLength: 0.42, soft: 0.06, point: 0.06 },
    body: c("#0a5cff"),
    overlap: c("#0d4fdc"),
    heart: c("#72bcfa"),
  });
  const lotus = star({ rays: 8, body: c("#3893ff"), inner: c("#72bcfa"), heart: c("#0a5cff") });
  const sun = star({ rays: 12, body: c("#f01f25"), inner: c("#ff9300"), heart: c("#ffc200") });
  // Back to front: the leaves first. Each plant turns slowly, half of them
  // the other way.
  const garden: Planted[] = [
    { at: vec2(260, 720), size: 420, angle: 0.6, plant: green },
    { at: vec2(880, 260), size: 400, angle: -0.9, plant: green },
    { at: vec2(1500, 760), size: 430, angle: 2.3, plant: green },
    { at: vec2(1760, 180), size: 380, angle: 2.8, plant: green },
    { at: vec2(80, 120), size: 360, angle: -2.1, plant: green },
    { at: vec2(1140, 960), size: 380, angle: 0.8, plant: green },
    { at: vec2(420, 320), size: 330, angle: 0, plant: marigold },
    { at: vec2(1560, 400), size: 360, angle: 0.2, plant: lotus },
    { at: vec2(1040, 600), size: 320, angle: 0.1, plant: dahlia },
    { at: vec2(230, 900), size: 270, angle: 0.3, plant: peony },
    { at: vec2(1780, 960), size: 240, angle: 0.5, plant: cornflower },
    { at: vec2(760, 110), size: 200, angle: 0.4, plant: sun },
    { at: vec2(1320, 140), size: 170, angle: 0, plant: dahlia },
    { at: vec2(660, 840), size: 210, angle: 0.2, plant: cornflower },
    { at: vec2(1910, 560), size: 190, angle: 0.7, plant: peony },
  ].map((planted, i) => ({ ...planted, angle: planted.angle + (i % 2 ? -1 : 1) * SPIN * time }));
  const ground = color(GROUND);
  return compute([width, height], (pixel) => {
    "use gpu";
    // In units of the scene.
    const p = pixel / scale;
    let dst = ground.xyz;
    for (const { at, size, angle, plant } of garden) {
      const q = place(p, at, size, angle);
      // A plant reaches 1 from its center: further, it has nothing to draw.
      if (length(q) < 1.05) {
        dst = plant(dst, q, size * scale);
      }
    }
    return vec4(dst, 1);
  });
};
