import {
  color,
  compute,
  cos,
  max,
  min,
  sin,
  u32,
  vec2,
  type Color,
  type RenderContext,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

import {
  capsule,
  cardAt,
  cardSide,
  circle,
  fill,
  fold,
  next,
  onCard,
  petal,
  place,
  polygon,
  smoothSubtract,
  smoothUnion,
  TAU,
  type Petal,
} from "./flowers";

// Flowers: four flat flowers, each made of a few discs. A shape is a distance,
// and shapes are combined like numbers: their union is the nearest, `min`;
// what they share is the farthest, `max`; one less another is `max(a, -b)`.
// The smooth versions of these round the creases. A petal is two discs
// intersected, a ring of petals is one petal in a folded plane, and a flower
// is its layers, drawn back to front in flat colors.
//
// One pass: a pixel finds the card it is on, and draws that card's flower.
// The shapes, the operators, the frames and the cards come from ./flowers.

// --- Parameters (edit me) -----------------------------------------------------

/** How fast the flowers turn, in turns per second. Two of them turn the other way. */
const SPIN = 0.02;

const PAPER: Color = "#efeee8";

interface Palette {
  yellow: Vec4;
  orange: Vec4;
  tangerine: Vec4;
  red: Vec4;
  crimson: Vec4;
  pink: Vec4;
  magenta: Vec4;
  blue: Vec4;
  navy: Vec4;
  azure: Vec4;
  sky: Vec4;
  green: Vec4;
}

const palette = (): Palette => ({
  yellow: color("#ffc200"),
  orange: color("#ff9300"),
  tangerine: color("#ff6a00"),
  red: color("#f01f25"),
  crimson: color("#b40709"),
  pink: color("#ff68d9"),
  magenta: color("#ff3399"),
  blue: color("#0a5cff"),
  navy: color("#0d4fdc"),
  azure: color("#3893ff"),
  sky: color("#72bcfa"),
  green: color("#008856"),
});

// --- Shapes -------------------------------------------------------------------

/**
 * A ring of petals, and where they overlap. A petal only meets its two
 * neighbors, so in its folded frame the ring is the petal and the next one
 * united, and the overlap is the same two intersected.
 */
interface Ring {
  union: number;
  overlap: number;
}

const ring = (p: Vec2, count: number, turn: number, shape: Petal): Ring => {
  "use gpu";
  const own = fold(p, count, turn);
  const a = petal(own, shape);
  const b = petal(next(own, count), shape);
  return { union: min(a, b), overlap: max(a, b) };
};

/** A scalloped disc: a disc of radius `at`, and a ring of lobes on its edge. */
const scallop = (p: Vec2, count: number, turn: number, at: number, radius: number) => {
  "use gpu";
  return min(circle(p, vec2(0), at), circle(fold(p, count, turn), vec2(0, at), radius));
};

/** A star: thin lenses through the center, each webbed to the next over `web`. */
const star = (p: Vec2, rays: number, turn: number, ray: Petal, web: number) => {
  "use gpu";
  const own = fold(p, rays, turn);
  return smoothUnion(petal(own, ray), petal(next(own, rays), ray), web);
};

// --- Flowers ------------------------------------------------------------------

/** Six discs that touch, a star in the gaps they leave, and a heart of three shapes. */
const blossom = (dst: Vec3, p: Vec2, px: number, c: Palette) => {
  "use gpu";
  const own = fold(p, 6, 0);
  // One disc, repeated: each touches the next.
  let color = fill(dst, circle(own, vec2(0, 2 / 3), 1 / 3), px, c.pink.xyz);
  // A star turned half a step: its points end where two petals touch.
  color = fill(color, star(p, 6, 0.5, { at: 0, halfWidth: 0.12, halfLength: 0.5774, soft: 0, point: 0 }, 0), px, c.magenta.xyz);
  // The heart: a hexagon grown round, each side hollowed by a large disc.
  const heart = polygon(p, 6, 0, 0.265) - 0.11;
  color = fill(color, smoothSubtract(heart, circle(own, vec2(0, 1.363), 1), 0.03), px, c.yellow.xyz);
  // An eye and six rays in orange: what they share takes the orange twice.
  const eye = circle(p, vec2(0), 0.18);
  const rays = petal(own, { at: 0, halfWidth: 0.05, halfLength: 0.33, soft: 0.03, point: 0 });
  color = fill(color, eye, px, c.orange.xyz);
  color = fill(color, rays, px, c.orange.xyz);
  return fill(color, max(eye, rays), px, c.orange.xyz * c.orange.xyz);
};

/** Two rings of pointed petals, the outer one showing its overlaps, around a scalloped disc and a star. */
const dahlia = (dst: Vec3, p: Vec2, px: number, c: Palette) => {
  "use gpu";
  const outer = ring(p, 8, 0, { at: 0.64, halfWidth: 0.3, halfLength: 0.33, soft: 0, point: 0.03 });
  let color = fill(dst, outer.union, px, c.red.xyz);
  color = fill(color, outer.overlap, px, c.crimson.xyz);
  const inner = ring(p, 8, 0, { at: 0.5, halfWidth: 0.2, halfLength: 0.2, soft: 0, point: 0.03 });
  color = fill(color, inner.union, px, c.orange.xyz);
  color = fill(color, scallop(p, 8, 0, 0.315, 0.135), px, c.yellow.xyz);
  color = fill(color, star(p, 8, 0, { at: 0, halfWidth: 0.032, halfLength: 0.265, soft: 0, point: 0 }, 0.05), px, c.red.xyz);
  return fill(color, circle(p, vec2(0), 0.06), px, c.crimson.xyz);
};

/** Two rings of long petals drawn out into tips, a scalloped disc, and eight stamens. */
const lotus = (dst: Vec3, p: Vec2, px: number, c: Palette) => {
  "use gpu";
  const outer = ring(p, 8, 0, { at: 0.5, halfWidth: 0.24, halfLength: 0.42, soft: 0, point: 0.08 });
  let color = fill(dst, outer.union, px, c.blue.xyz);
  color = fill(color, outer.overlap, px, c.navy.xyz);
  const inner = ring(p, 8, 0, { at: 0.42, halfWidth: 0.19, halfLength: 0.3, soft: 0.05, point: 0.03 });
  color = fill(color, inner.union, px, c.azure.xyz);
  color = fill(color, scallop(p, 8, 0, 0.31, 0.13), px, c.sky.xyz);
  color = fill(color, circle(p, vec2(0), 0.13), px, c.navy.xyz);
  // A stamen: a thin stem that swells into the disc at its end.
  const own = fold(p, 8, 0);
  const stem = capsule(own, vec2(0), vec2(0, 0.29), 0.02);
  return fill(color, smoothUnion(stem, circle(own, vec2(0, 0.29), 0.042), 0.06), px, c.blue.xyz);
};

/** Scallops all the way in: sixteen lobes, eight two-lobed petals split by thin cuts, and a scalloped ring. */
const marigold = (dst: Vec3, p: Vec2, px: number, c: Palette) => {
  "use gpu";
  let color = fill(dst, scallop(p, 16, 0, 0.8, 0.2), px, c.tangerine.xyz);
  // Eight petals of two lobes: a disc and the nearest lobe, less the cut
  // between two petals, with a round shoulder.
  const own = fold(p, 8, 0.5);
  const body = min(circle(p, vec2(0), 0.62), circle(own, 0.62 * vec2(sin(0.18), cos(0.18)), 0.155));
  const edge = vec2(sin(TAU / 16), cos(TAU / 16));
  color = fill(color, smoothSubtract(body, capsule(own, 0.38 * edge, edge, 0.012), 0.04), px, c.orange.xyz);
  // A ring: one scallop less another. The petals show through its hole.
  const hole = scallop(p, 16, 0, 0.27, 0.065);
  color = fill(color, max(scallop(p, 16, 0.5, 0.42, 0.085), -hole), px, c.yellow.xyz);
  // In the hole: eight spokes, eight small petals between them, and a dot.
  color = fill(color, capsule(fold(p, 8, 0), vec2(0, 0.105), vec2(0, 0.2), 0.011), px, c.tangerine.xyz);
  color = fill(color, capsule(own, vec2(0, 0.075), vec2(0, 0.12), 0.028), px, c.yellow.xyz);
  return fill(color, circle(p, vec2(0), 0.03), px, c.tangerine.xyz);
};

/** The flower of a card, on its ground. */
const flower = (index: number, p: Vec2, px: number, c: Palette) => {
  "use gpu";
  switch (u32(index)) {
    case 0:
      return blossom(c.blue.xyz, p, px, c);
    case 1:
      return dahlia(c.pink.xyz, p, px, c);
    case 2:
      return lotus(c.yellow.xyz, p, px, c);
    default:
      return marigold(c.green.xyz, p, px, c);
  }
};

// --- The page -----------------------------------------------------------------

export const render = ({ time, width, height, scale }: RenderContext) => {
  // A flower reaches 1 from its center at `size` units of the scene.
  const side = cardSide(width, height, scale);
  const size = 0.38 * side;
  const colors = palette();
  const paper = color(PAPER);
  return compute([width, height], (pixel) => {
    "use gpu";
    // In units of the scene.
    const p = pixel / scale;
    const card = cardAt(p, vec2(width, height) / (2 * scale), side);
    const angle = TAU * SPIN * time * card.spin;
    const bed = flower(card.index, place(p, card.center, size, angle), size * scale, colors);
    return onCard(paper.xyz, bed, p, card, side, scale);
  });
};
