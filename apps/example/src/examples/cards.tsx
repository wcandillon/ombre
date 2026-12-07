// The page of four cards, a flower on each, that Flowers, Misprint, Echoes
// and Stickers are drawn on. A pixel finds the card it is on; the example
// draws that card's flower, in the card's frame.

import { abs, mix, step, vec2, vec4, type Vec2, type Vec3 } from "@wcandillon/retine";

import { coverage, roundedRect } from "./flowers";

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
