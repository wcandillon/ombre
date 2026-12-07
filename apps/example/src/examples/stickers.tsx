// Stickers: four die-cut flowers. Each flower is one shape, a blob of
// ./flowers (a heart and its petals, melted together), and everything else is
// that same shape grown, shrunk or moved: a white border is the shape grown,
// the shadow is the border seen from a pixel moved towards the light, and a
// gloss and a shade are the shape shrunk, less itself moved a little. Flat
// colors, no blur: every layer is a distance and a color.
//
// One pass: a pixel finds the card it is on, and draws that card's sticker.

import {
  color,
  compute,
  max,
  mix,
  u32,
  vec2,
  vec3,
  type Color,
  type RenderContext,
  type Tuple,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

import { cardAt, cardSide, onCard } from "./cards";
import { blob, circle, fill, fold, place, TAU, type Blob } from "./flowers";

// --- Parameters (edit me) -----------------------------------------------------

/** How fast the flowers turn, in turns per second. Two of them turn the other way. */
const SPIN = 0.02;
/** The die-cut border, in units of the flower: it reaches about 1. */
const BORDER = 0.075;
/** How far inside the edge the gloss and the shade sit. */
const INSET = 0.04;
/** How thick they get, as a share of the shadow's throw. */
const SHEEN = 0.3;
/** Where the shadow falls, as a share of a card's side: the light is at the top left. */
const THROW = vec2(0.045, 0.06);

const PAGE: Color = "#15102a";
const WHITE: Color = "#fffaf2";

interface Sticker {
  flower: Blob;
  /** How many seeds ring its heart. */
  seeds: number;
  ground: Color;
  body: Color;
  heart: Color;
}

/** The cards: 0 and 1 on top, 2 and 3 below. */
const CARDS: Tuple<Sticker, 4> = [
  {
    flower: { count: 5, turn: 0, at: 0.52, halfWidth: 0.3, halfLength: 0.3, soft: 0, heart: 0.3, melt: 0.05 },
    seeds: 5,
    ground: "#4a1fb8",
    body: "#ff5fa8",
    heart: "#ffe24a",
  },
  {
    flower: { count: 9, turn: 0, at: 0.56, halfWidth: 0.14, halfLength: 0.36, soft: 0.1, heart: 0.34, melt: 0.025 },
    seeds: 9,
    ground: "#b0125c",
    body: "#ffe24a",
    heart: "#ff5fa8",
  },
  {
    flower: { count: 4, turn: 0.5, at: 0.46, halfWidth: 0.36, halfLength: 0.4, soft: 0.2, heart: 0.2, melt: 0.05 },
    seeds: 4,
    ground: "#0a6a78",
    body: "#52e5b4",
    heart: "#b9a3ff",
  },
  {
    flower: { count: 6, turn: 0, at: 0.52, halfWidth: 0.2, halfLength: 0.42, soft: 0.08, heart: 0.3, melt: 0.035 },
    seeds: 6,
    ground: "#1c2f9c",
    body: "#5fc4ff",
    heart: "#ffe24a",
  },
];

// --- A sticker ----------------------------------------------------------------

/** A card's sticker and its colors, as the GPU reads them. */
interface Paint {
  flower: Blob;
  seeds: number;
  ground: Vec4;
  body: Vec4;
  heart: Vec4;
}

/**
 * A sticker over `dst`: `p` is the pixel in the flower's frame, `away` the
 * pixel moved towards the light. A shape that is at `away` casts its shadow
 * at `p`.
 */
const sticker = (dst: Vec3, p: Vec2, away: Vec2, px: number, paint: Paint, white: Vec3) => {
  "use gpu";
  const body = paint.body.xyz;
  const dark = 0.55 * paint.ground.xyz;
  const shape = blob(p, paint.flower);
  // The shadow, the border, then the sticker itself.
  let color = fill(dst, blob(away, paint.flower) - BORDER, px, dark);
  color = fill(color, shape - BORDER, px, white);
  color = fill(color, shape, px, body);
  // The gloss and the shade: the shape shrunk, less the same seen from a
  // little towards the light, or a little away from it. Two slivers, that hug
  // the lit edge and the far one.
  const inset = shape + INSET;
  const toLight = SHEEN * (away - p);
  const lit = blob(p + toLight, paint.flower) + INSET;
  color = fill(color, max(inset, -lit), px, mix(body, vec3(1), 0.55));
  const unlit = blob(p - toLight, paint.flower) + INSET;
  return fill(color, max(inset, -unlit), px, mix(body, dark, 0.3));
};

/** A heart: a disc, with a ring of seeds around a larger one. */
const heart = (dst: Vec3, p: Vec2, px: number, paint: Paint) => {
  "use gpu";
  const radius = 0.21;
  const seed = paint.ground.xyz;
  let color = fill(dst, circle(p, vec2(0), radius), px, paint.heart.xyz);
  color = fill(color, circle(fold(p, paint.seeds, 0), vec2(0, 0.58 * radius), 0.15 * radius), px, seed);
  return fill(color, circle(p, vec2(0), 0.22 * radius), px, seed);
};

// --- The page -----------------------------------------------------------------

export const render = ({ time, width, height, scale }: RenderContext) => {
  // A flower reaches 1 from its center at `size` units of the scene.
  const side = cardSide(width, height, scale);
  const size = 0.33 * side;
  const shadow = vec2(THROW.x * side, THROW.y * side);
  const paints = CARDS.map(
    ({ flower, seeds, ground, body, heart }): Paint => ({
      flower,
      seeds,
      ground: color(ground),
      body: color(body),
      heart: color(heart),
    }),
  );
  const page = color(PAGE);
  const white = color(WHITE);
  return compute([width, height], (pixel) => {
    "use gpu";
    // In units of the scene.
    const p = pixel / scale;
    const card = cardAt(p, vec2(width, height) / (2 * scale), side);
    const paint = paints[u32(card.index)];
    const angle = TAU * SPIN * time * card.spin;
    const frame = place(p, card.center, size, angle);
    const away = place(p - shadow, card.center, size, angle);
    const px = size * scale;
    const bed = heart(sticker(paint.ground.xyz, frame, away, px, paint, white.xyz), frame, px, paint);
    return onCard(page.xyz, bed, p, card, side, scale);
  });
};
