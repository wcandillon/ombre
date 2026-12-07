// Echoes: four flowers made of their own distance. A flower is one shape, a
// heart and a ring of petals melted together, and the picture is that shape
// drawn again and again: shrunk band by band towards its heart, and grown band
// by band into the ground. The echoes travel outward, from the heart to the
// rim and from the rim into the ground.
//
// One pass. The distance to the flower is computed once per pixel: every band
// is a flat color over that distance, shifted. The flower's shape and its frame
// come from ./flowers, the cards from ./cards.

import {
  clamp,
  color,
  compute,
  fract,
  max,
  mix,
  u32,
  vec2,
  type Color,
  type RenderContext,
  type Tuple,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

import { cardAt, cardSide, onCard } from "./cards";
import { blob, fill, place, TAU, type Blob } from "./flowers";

// --- Parameters (edit me) -----------------------------------------------------

/** How far apart the echoes are, in units of the flower: it reaches about 1. */
const BAND = 0.085;
/** How many echoes reach a point each second. */
const FLOW = 0.25;
/** How fast the flowers turn, in turns per second. Two of them turn the other way. */
const SPIN = 0;
/** How many echoes around the flower, and inside it. */
const RIPPLES = 5;
const BANDS = 8;
/** How far the ground takes the flower's color, in the echo next to it. */
const HALO = 0.6;

const PAGE: Color = "#efeee8";

/**
 * The style of a card: its flower, a blob of ./flowers (a heart, and a ring of lenses
 * melted into it), in units of the flower, and its colors.
 */
interface Style {
  flower: Blob;
  /** How deep the inner echoes go before they take the heart's color. */
  depth: number;
  ground: Color;
  rim: Color;
  heart: Color;
}

/** The cards: 0 and 1 on top, 2 and 3 below. */
const CARDS: Tuple<Style, 4> = [
  {
    flower: { count: 5, turn: 0, at: 0.56, halfWidth: 0.3, halfLength: 0.36, soft: 0.12, heart: 0.3, melt: 0.05 },
    depth: 0.42,
    ground: "#2a0f4a",
    rim: "#ff2e88",
    heart: "#ffd23f",
  },
  {
    flower: { count: 8, turn: 0, at: 0.52, halfWidth: 0.19, halfLength: 0.46, soft: 0, heart: 0.3, melt: 0.035 },
    depth: 0.4,
    ground: "#04403f",
    rim: "#00c2a8",
    heart: "#f2ff9a",
  },
  {
    flower: { count: 3, turn: 0, at: 0.46, halfWidth: 0.4, halfLength: 0.5, soft: 0.2, heart: 0.2, melt: 0.07 },
    depth: 0.5,
    ground: "#ff7a1a",
    rim: "#c0123c",
    heart: "#ffd0dc",
  },
  {
    flower: { count: 13, turn: 0, at: 0.6, halfWidth: 0.1, halfLength: 0.38, soft: 0.06, heart: 0.36, melt: 0.02 },
    depth: 0.4,
    ground: "#0a2a8c",
    rim: "#2f8fff",
    heart: "#f5fbff",
  },
];

// --- Echoes -------------------------------------------------------------------

/** A card's flower and its colors, as the GPU reads them. */
interface Paint {
  flower: Blob;
  depth: number;
  ground: Vec4;
  rim: Vec4;
  heart: Vec4;
}

/**
 * The whole picture is one shape and its distance: the flower is drawn, then
 * drawn again shrunk by a band, and again, each time in a color further along
 * the way from its rim to its heart. Outside, the same shape grown by a band,
 * and again, fades into the ground. An echo takes its color from where it is,
 * so the ones that reach the rim, or the last ripple, vanish without a jump.
 */
const echoes = (p: Vec2, px: number, paint: Paint, time: number) => {
  "use gpu";
  const ground = paint.ground.xyz;
  const rim = paint.rim.xyz;
  const heart = paint.heart.xyz;
  const shape = blob(p, paint.flower);
  const phase = fract(time * FLOW);
  const reach = (RIPPLES + 1) * BAND;
  let color = ground;
  // The ripples, from the farthest in: the shape grown by `d`.
  for (let j = RIPPLES; j >= 0; j--) {
    const d = (j + phase) * BAND;
    color = fill(color, shape - d, px, mix(ground, rim, HALO * (1 - d / reach)));
  }
  // The flower, then its echoes inward: the shape shrunk by `d`.
  for (let j = 0; j <= BANDS; j++) {
    const d = max(j - phase, 0) * BAND;
    color = fill(color, shape + d, px, mix(rim, heart, clamp(d / paint.depth, 0, 1)));
  }
  return color;
};

// --- The page -----------------------------------------------------------------

export const render = ({ time, width, height, scale }: RenderContext) => {
  // A flower reaches 1 from its center at `size` units of the scene.
  const side = cardSide(width, height, scale);
  const size = 0.29 * side;
  // The colors, as vectors: a pass captures a tuple of them.
  const paints = CARDS.map(
    ({ flower, depth, ground, rim, heart }): Paint => ({
      flower,
      depth,
      ground: color(ground),
      rim: color(rim),
      heart: color(heart),
    }),
  );
  const page = color(PAGE);
  return compute([width, height], (pixel) => {
    "use gpu";
    // In units of the scene.
    const p = pixel / scale;
    const card = cardAt(p, vec2(width, height) / (2 * scale), side);
    const angle = TAU * SPIN * time * card.spin;
    const bed = echoes(place(p, card.center, size, angle), size * scale, paints[u32(card.index)], time);
    return onCard(page.xyz, bed, p, card, side, scale);
  });
};
