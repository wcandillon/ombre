// Flowers: four flat flowers, each made of a few discs. A shape is a distance,
// and shapes are combined like numbers: their union is the nearest, `min`;
// what they share is the farthest, `max`; one less another is `max(a, -b)`.
// The smooth versions of these round the creases. A petal is two discs
// intersected, a ring of petals is one petal in a folded plane, and a flower
// is its layers, drawn back to front in flat colors.
//
// One pass: a pixel finds the card it is on, and draws that card's flower.
// The shapes, the operators, the rings and the frames come from ./flowers,
// the cards from ./cards.

import {
  color,
  compute,
  cos,
  max,
  min,
  sin,
  u32,
  vec2,
  type RenderContext,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

import { cardAt, cardSide, onCard } from "./cards";
import {
  capsule,
  circle,
  fill,
  fold,
  petal,
  place,
  polygon,
  ring,
  scallop,
  smoothSubtract,
  smoothUnion,
  star,
  TAU,
} from "./flowers";

// --- Parameters (edit me) -----------------------------------------------------

/** How fast the flowers turn, in turns per second. Two of them turn the other way. */
const SPIN = 0.02;

const PAPER = color("#efeee8");
const YELLOW = color("#ffc200");
const ORANGE = color("#ff9300");
const TANGERINE = color("#ff6a00");
const RED = color("#f01f25");
const CRIMSON = color("#b40709");
const PINK = color("#ff68d9");
const MAGENTA = color("#ff3399");
const BLUE = color("#0a5cff");
const NAVY = color("#0d4fdc");
const AZURE = color("#3893ff");
const SKY = color("#72bcfa");
const GREEN = color("#008856");

// --- Flowers ------------------------------------------------------------------

/** Six discs that touch, a star in the gaps they leave, and a heart of three shapes. */
const blossom = (dst: Vec3, p: Vec2, px: number) => {
  "use gpu";
  const own = fold(p, 6, 0);
  // One disc, repeated: each touches the next.
  let color = fill(dst, circle(own, vec2(0, 2 / 3), 1 / 3), px, PINK.xyz);
  // A star turned half a step: its points end where two petals touch.
  color = fill(color, star(p, 6, 0.5, { at: 0, halfWidth: 0.12, halfLength: 0.5774, soft: 0, point: 0 }, 0), px, MAGENTA.xyz);
  // The heart: a hexagon grown round, each side hollowed by a large disc.
  const heart = polygon(p, 6, 0, 0.265) - 0.11;
  color = fill(color, smoothSubtract(heart, circle(own, vec2(0, 1.363), 1), 0.03), px, YELLOW.xyz);
  // An eye and six rays in orange: what they share takes the orange twice.
  const eye = circle(p, vec2(0), 0.18);
  const rays = petal(own, { at: 0, halfWidth: 0.05, halfLength: 0.33, soft: 0.03, point: 0 });
  color = fill(color, eye, px, ORANGE.xyz);
  color = fill(color, rays, px, ORANGE.xyz);
  return fill(color, max(eye, rays), px, ORANGE.xyz * ORANGE.xyz);
};

/** Two rings of pointed petals, the outer one showing its overlaps, around a scalloped disc and a star. */
const dahlia = (dst: Vec3, p: Vec2, px: number) => {
  "use gpu";
  const outer = ring(p, 8, 0, { at: 0.64, halfWidth: 0.3, halfLength: 0.33, soft: 0, point: 0.03 });
  let color = fill(dst, outer.union, px, RED.xyz);
  color = fill(color, outer.overlap, px, CRIMSON.xyz);
  const inner = ring(p, 8, 0, { at: 0.5, halfWidth: 0.2, halfLength: 0.2, soft: 0, point: 0.03 });
  color = fill(color, inner.union, px, ORANGE.xyz);
  color = fill(color, scallop(p, 8, 0, 0.315, 0.135), px, YELLOW.xyz);
  color = fill(color, star(p, 8, 0, { at: 0, halfWidth: 0.032, halfLength: 0.265, soft: 0, point: 0 }, 0.05), px, RED.xyz);
  return fill(color, circle(p, vec2(0), 0.06), px, CRIMSON.xyz);
};

/** Two rings of long petals drawn out into tips, a scalloped disc, and eight stamens. */
const lotus = (dst: Vec3, p: Vec2, px: number) => {
  "use gpu";
  const outer = ring(p, 8, 0, { at: 0.5, halfWidth: 0.24, halfLength: 0.42, soft: 0, point: 0.08 });
  let color = fill(dst, outer.union, px, BLUE.xyz);
  color = fill(color, outer.overlap, px, NAVY.xyz);
  const inner = ring(p, 8, 0, { at: 0.42, halfWidth: 0.19, halfLength: 0.3, soft: 0.05, point: 0.03 });
  color = fill(color, inner.union, px, AZURE.xyz);
  color = fill(color, scallop(p, 8, 0, 0.31, 0.13), px, SKY.xyz);
  color = fill(color, circle(p, vec2(0), 0.13), px, NAVY.xyz);
  // A stamen: a thin stem that swells into the disc at its end.
  const own = fold(p, 8, 0);
  const stem = capsule(own, vec2(0), vec2(0, 0.29), 0.02);
  return fill(color, smoothUnion(stem, circle(own, vec2(0, 0.29), 0.042), 0.06), px, BLUE.xyz);
};

/** Scallops all the way in: sixteen lobes, eight two-lobed petals split by thin cuts, and a scalloped ring. */
const marigold = (dst: Vec3, p: Vec2, px: number) => {
  "use gpu";
  let color = fill(dst, scallop(p, 16, 0, 0.8, 0.2), px, TANGERINE.xyz);
  // Eight petals of two lobes: a disc and the nearest lobe, less the cut
  // between two petals, with a round shoulder.
  const own = fold(p, 8, 0.5);
  const body = min(circle(p, vec2(0), 0.62), circle(own, 0.62 * vec2(sin(0.18), cos(0.18)), 0.155));
  const edge = vec2(sin(TAU / 16), cos(TAU / 16));
  color = fill(color, smoothSubtract(body, capsule(own, 0.38 * edge, edge, 0.012), 0.04), px, ORANGE.xyz);
  // A ring: one scallop less another. The petals show through its hole.
  const hole = scallop(p, 16, 0, 0.27, 0.065);
  color = fill(color, max(scallop(p, 16, 0.5, 0.42, 0.085), -hole), px, YELLOW.xyz);
  // In the hole: eight spokes, eight small petals between them, and a dot.
  color = fill(color, capsule(fold(p, 8, 0), vec2(0, 0.105), vec2(0, 0.2), 0.011), px, TANGERINE.xyz);
  color = fill(color, capsule(own, vec2(0, 0.075), vec2(0, 0.12), 0.028), px, YELLOW.xyz);
  return fill(color, circle(p, vec2(0), 0.03), px, TANGERINE.xyz);
};

/** The flower of a card, on its ground. */
const flower = (index: number, p: Vec2, px: number) => {
  "use gpu";
  switch (u32(index)) {
    case 0:
      return blossom(BLUE.xyz, p, px);
    case 1:
      return dahlia(PINK.xyz, p, px);
    case 2:
      return lotus(YELLOW.xyz, p, px);
    default:
      return marigold(GREEN.xyz, p, px);
  }
};

// --- The page -----------------------------------------------------------------

export const render = ({ time, width, height, scale }: RenderContext) => {
  // A flower reaches 1 from its center at `size` units of the scene.
  const side = cardSide(width, height, scale);
  const size = 0.38 * side;
  return compute([width, height], (pixel) => {
    "use gpu";
    // In units of the scene.
    const p = pixel / scale;
    const card = cardAt(p, vec2(width, height) / (2 * scale), side);
    const angle = TAU * SPIN * time * card.spin;
    const bed = flower(card.index, place(p, card.center, size, angle), size * scale);
    return onCard(PAPER.xyz, bed, p, card, side, scale);
  });
};
