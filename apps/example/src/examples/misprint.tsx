// Misprint: four flowers, printed and not painted. Every petal is a drawing of
// its own in one of four inks, which multiplies what is already printed: no
// ink covers another. Where petals overlap, the ink is printed twice; where two
// plates overlap, the inks mix. Nobody chose the colors of those overlaps, and
// they are the picture. Each plate slips a little: no plate lands exactly where
// the last one did.
//
// One pass. A pixel finds the card it is on and prints that card's flower: a
// ring of petals is a loop, and a petal is a lens, what two discs share.
// The lens and the frames come from ./flowers, the cards from ./cards.

import {
  atan2,
  color,
  compute,
  cos,
  length,
  mix,
  sin,
  u32,
  vec2,
  vec3,
  type Color,
  type RenderContext,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

import { cardAt, cardSide, onCard } from "./cards";
import { circle, coverage, fill, lens, place, TAU } from "./flowers";

// --- Parameters (edit me) -----------------------------------------------------

/** How fast the flowers turn, in turns per second. Two of them turn the other way. */
const SPIN = 0.02;
/** How far a plate slips, in units of the scene. */
const MISPRINT = 2.5;
/** How much ink a petal lays on: below 1, a second pass of the same ink still shows. */
const DENSITY = 0.8;

const PAGE: Color = "#2b2a33";
const PAPER: Color = "#f7f2e6";
const PINK: Color = "#ff48b0";
const YELLOW: Color = "#ffe800";
const AQUA: Color = "#5ec8e5";
const BLUE: Color = "#0078bf";

// --- Frames -------------------------------------------------------------------

/**
 * The frame of copy `index` of a ring of `count` around the origin: y runs
 * from the center out along the copy's axis, x across it. Copy 0 points up
 * and the copies go clockwise; a fraction turns the ring. A turn keeps
 * lengths, so a pixel is as many units as before.
 */
const copy = (p: Vec2, count: number, index: number) => {
  "use gpu";
  const a = atan2(p.x, -p.y) - (index * TAU) / count;
  return length(p) * vec2(sin(a), cos(a));
};

// --- Inks ---------------------------------------------------------------------

/** An ink, and how its plate slips, in units of the flower. */
interface Ink {
  color: Vec4;
  slip: Vec2;
}

interface Inks {
  paper: Vec4;
  pink: Ink;
  yellow: Ink;
  aqua: Ink;
  blue: Ink;
}

/**
 * The multiply blend mode: an ink takes light away, it never covers. A petal
 * that covers `cover` of the pixel lays on that much ink, times `DENSITY`.
 */
const print = (dst: Vec3, ink: Ink, cover: number) => {
  "use gpu";
  return dst * mix(vec3(1), ink.color.xyz, cover * DENSITY);
};

interface Petals {
  count: number;
  /** Turns the ring, in copies: 0.5 puts its petals between those of another. */
  turn: number;
  at: number;
  halfWidth: number;
  halfLength: number;
}

/**
 * One plate: `count` lenses around the center, each a drawing of its own. They
 * are not merged into one shape: where k petals overlap, the ink is printed k
 * times.
 */
const printPetals = (dst: Vec3, p: Vec2, px: number, ink: Ink, petals: Petals) => {
  "use gpu";
  const plate = p + ink.slip;
  let color = dst;
  for (let i = 0; i < petals.count; i++) {
    const petal = copy(plate, petals.count, i + petals.turn);
    const d = lens(petal, petals.at, petals.halfWidth, petals.halfLength, 0);
    color = print(color, ink, coverage(d, px));
  }
  return color;
};

/** One disc, for a heart over a flower: a ring of one lens as wide as it is long. */
const printDisc = (dst: Vec3, p: Vec2, px: number, ink: Ink, radius: number) => {
  "use gpu";
  return printPetals(dst, p, px, ink, {
    count: 1,
    turn: 0,
    at: 0,
    halfWidth: radius,
    halfLength: radius,
  });
};

/**
 * A knockout: a hole left in every plate, where the paper shows. It is the one
 * drawing here that covers, in the paper's color. It does not slip.
 */
const knockout = (dst: Vec3, p: Vec2, px: number, paper: Vec4, radius: number) => {
  "use gpu";
  return fill(dst, circle(p, vec2(0), radius), px, paper.xyz);
};

// --- Flowers: two or three plates each -----------------------------------------

/** Ten discs around the center, pink and yellow in turn. */
const rosette = (dst: Vec3, p: Vec2, px: number, inks: Inks) => {
  "use gpu";
  let color = printPetals(dst, p, px, inks.yellow, { count: 5, turn: 0.5, at: 0.56, halfWidth: 0.44, halfLength: 0.44 });
  color = printPetals(color, p, px, inks.pink, { count: 5, turn: 0, at: 0.5, halfWidth: 0.4, halfLength: 0.4 });
  color = knockout(color, p, px, inks.paper, 0.1);
  return printDisc(color, p, px, inks.aqua, 0.1);
};

/** Six wide petals in aqua, and six narrower ones in pink between them. */
const lily = (dst: Vec3, p: Vec2, px: number, inks: Inks) => {
  "use gpu";
  let color = printPetals(dst, p, px, inks.aqua, { count: 6, turn: 0, at: 0.5, halfWidth: 0.27, halfLength: 0.5 });
  color = printPetals(color, p, px, inks.pink, { count: 6, turn: 0.5, at: 0.42, halfWidth: 0.2, halfLength: 0.42 });
  color = knockout(color, p, px, inks.paper, 0.13);
  return printDisc(color, p, px, inks.yellow, 0.13);
};

/** Slender petals, twelve yellow and twelve blue. */
const aster = (dst: Vec3, p: Vec2, px: number, inks: Inks) => {
  "use gpu";
  let color = printPetals(dst, p, px, inks.yellow, { count: 12, turn: 0.5, at: 0.5, halfWidth: 0.14, halfLength: 0.4 });
  color = printPetals(color, p, px, inks.blue, { count: 12, turn: 0, at: 0.58, halfWidth: 0.11, halfLength: 0.42 });
  color = knockout(color, p, px, inks.paper, 0.2);
  color = printDisc(color, p, px, inks.pink, 0.2);
  return printDisc(color, p, px, inks.yellow, 0.1);
};

/** Two wreaths of discs, aqua outside and yellow inside. */
const wreath = (dst: Vec3, p: Vec2, px: number, inks: Inks) => {
  "use gpu";
  let color = printPetals(dst, p, px, inks.aqua, { count: 9, turn: 0, at: 0.66, halfWidth: 0.34, halfLength: 0.34 });
  color = printPetals(color, p, px, inks.yellow, { count: 9, turn: 0.5, at: 0.42, halfWidth: 0.3, halfLength: 0.3 });
  color = knockout(color, p, px, inks.paper, 0.16);
  return printDisc(color, p, px, inks.pink, 0.16);
};

/** The flower of a card, on its paper: 0 and 1 on top, 2 and 3 below. */
const flower = (card: number, p: Vec2, px: number, inks: Inks) => {
  "use gpu";
  const paper = inks.paper.xyz;
  switch (u32(card)) {
    case 0:
      return rosette(paper, p, px, inks);
    case 1:
      return lily(paper, p, px, inks);
    case 2:
      return aster(paper, p, px, inks);
    default:
      return wreath(paper, p, px, inks);
  }
};

// --- The page -----------------------------------------------------------------

export const render = ({ time, width, height, scale }: RenderContext) => {
  // A flower reaches 1 from its center at `size` units of the scene.
  const side = cardSide(width, height, scale);
  const size = 0.38 * side;
  // An ink, and the way its plate slips, in units of the flower.
  const ink = (value: Color, x: number, y: number): Ink => ({
    color: color(value),
    slip: vec2((x * MISPRINT) / size, (y * MISPRINT) / size),
  });
  const inks: Inks = {
    paper: color(PAPER),
    pink: ink(PINK, 1, 0.4),
    yellow: ink(YELLOW, -0.5, 1),
    aqua: ink(AQUA, -0.8, -0.7),
    blue: ink(BLUE, 0.6, -0.9),
  };
  const page = color(PAGE);
  return compute([width, height], (pixel) => {
    "use gpu";
    // In units of the scene.
    const p = pixel / scale;
    const card = cardAt(p, vec2(width, height) / (2 * scale), side);
    const angle = TAU * SPIN * time * card.spin;
    const bed = flower(card.index, place(p, card.center, size, angle), size * scale, inks);
    return onCard(page.xyz, bed, p, card, side, scale);
  });
};
