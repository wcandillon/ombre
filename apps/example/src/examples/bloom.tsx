// Bloom: Misprint's aqua and pink flower, with hundreds of petals, and it
// never stops opening. The petals grow on a spiral, as in a sunflower: each
// new one comes out of the heart a golden angle away from the last, and
// pushes the others out. Two plates print them, one in aqua, one in pink,
// turning opposite ways. An ink never covers another: wherever petals cross,
// the inks mix, and the mixes never stop changing.
//
// Focus blurs its picture in a third pass, a hundred samples per pixel. Here
// the blur is no pass at all. A shape is a distance, and its edge is a ramp
// over that distance: one pixel wide, it is sharp; wider, it is blurred. Each
// petal has an edge of its own: the farther the petal is from the ring the
// lens focuses on, the wider. The focus sweeps from the heart to the rim and
// back; press to focus where you point.
//
// Two passes, as in Meadow: a tile keeps the petals that reach it, and a
// blurred petal reaches farther than a sharp one. The CPU lays the flower
// out every frame. A shape, and the size of a tile, come from ./drawings.

import {
  abs,
  color,
  compute,
  dot,
  length,
  max,
  mix,
  smoothstep,
  useCompute,
  vec2,
  vec3,
  vec4,
  type Color,
  type List,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

import { disc, REACH, TILE, type Shape } from "./drawings";

// --- Parameters (edit me) -----------------------------------------------------

/** How many petals each plate prints. */
const PETALS = 400;
/** How many petals a plate grows each second: a petal takes PETALS / GROWTH seconds from the heart to the rim. */
const GROWTH = 4.5;
/** How fast the plates turn, in turns per second: the aqua one clockwise, the pink one the other way. */
const SPIN = 0.003;
/** How far a plate slips, in units of the scene. */
const MISPRINT = 4;
/** How much ink a petal lays on: below 1, a second pass of the same ink still shows. */
const DENSITY = 0.75;
/** How blurred a petal is, a whole flower away from the focus: the width of its edge, in units of the scene. */
const APERTURE = 29;
/** How fast the focus sweeps, in radians per second. */
const SWEEP = 0.25;

/** From the heart to where a petal ends its life, and the heart itself, in units of the scene. */
const RADIUS = 480;
const HEART = 58;

const PAPER = color("#f7f2e6");
const PINK: Color = "#ff48b0";
const YELLOW: Color = "#ffe800";
const AQUA: Color = "#5ec8e5";

/** A plate: its ink, how it slips, which way it turns, and its petals, in units of the room each one has. */
interface Plate {
  ink: Color;
  slip: [number, number];
  spin: number;
  /** How far ahead of the other plate its petals are born, in petals. */
  ahead: number;
  halfWidth: number;
  halfLength: number;
}

/** Wide petals in aqua, and narrower ones in pink, born between them. */
const PLATES: Plate[] = [
  { ink: AQUA, slip: [-0.8, -0.7], spin: 1, ahead: 0, halfWidth: 0.34, halfLength: 0.8 },
  { ink: PINK, slip: [1, 0.4], spin: -1, ahead: 0.5, halfWidth: 0.26, halfLength: 0.72 },
];

// --- Shapes -------------------------------------------------------------------

/**
 * The distance to a lens whose axis is y: what two discs share. It is the
 * farthest of the two discs, but past an end of the lens, where the nearest
 * point is its tip. A sharp edge only reads a distance next to the shape,
 * where the farthest of the two discs would do; a blurred one reads it far
 * from it.
 */
const lens = (p: Vec2, halfWidth: number, halfLength: number) => {
  "use gpu";
  const q = abs(p);
  // How far the centers of the two discs sit on each side of the axis. A
  // petal is born with no width at all.
  const off = (0.5 * (halfLength * halfLength - halfWidth * halfWidth)) / max(halfWidth, 1e-4);
  if (halfLength * q.x < off * (q.y - halfLength)) {
    return length(q - vec2(0, halfLength));
  }
  return length(q + vec2(off, 0)) - (off + halfWidth);
};

/**
 * A petal: a lens around `at`, along `axis`, a vector of length 1. The heart
 * is a hole left in the plate, `hole` around `heart`: a petal comes out from
 * under it.
 */
const petal =
  ({ at, axis, halfWidth, halfLength, heart, hole }: { at: Vec2; axis: Vec2; halfWidth: number; halfLength: number; heart: Vec2; hole: number }): Shape =>
  (p) => {
    "use gpu";
    const q = p - at;
    // In the petal's frame: x across it, y along its axis.
    const own = vec2(axis.x * q.y - axis.y * q.x, dot(axis, q));
    return max(lens(own, halfWidth, halfLength), hole - length(p - heart));
  };

// --- Prints -------------------------------------------------------------------

/** What a plate prints: a shape, in an ink. */
interface Print {
  shape: Shape;
  ink: Vec4;
  /** How much ink it lays on. */
  density: number;
  /** How wide its edge is, on each side of it: half a pixel when it is sharp. */
  feather: number;
}

/**
 * How much of a pixel a shape covers, through a blur: a ramp over its
 * distance `d`, `feather` wide on each side of its edge.
 */
const feathered = (d: number, feather: number) => {
  "use gpu";
  return 1 - smoothstep(-feather, feather, d);
};

// --- Two passes ---------------------------------------------------------------

const Paper = () => {
  "use gpu";
  return PAPER;
};

/**
 * Prints what its tile kept. The multiply blend mode: an ink takes light
 * away, it never covers, so the prints come in any order.
 */
const Prints = ({ prints, scale }: { prints: Print[]; scale: number }) => {
  "use gpu";
  const { globalInvocationId } = useCompute();
  const p = globalInvocationId + 0.5;
  const q = p / scale;
  let dst = PAPER.xyz;
  for (const { shape, ink, density, feather } of prints) {
    dst = dst * mix(vec3(1), ink.xyz, density * feathered(shape(q), feather));
  }
  return vec4(dst, 1);
};

// Runs once per tile. Meadow's question, can this shape reach me, with one
// more term: a shape reaches as far as its edge is wide. A tile keeps 96
// prints at most: this flower needs them only in a picture so small that a
// tile holds a good part of it.
const Tile = ({ tile, prints, scale }: { tile: Vec2; prints: Print[]; scale: number }) => {
  "use gpu";
  const center = ((tile + 0.5) * TILE) / scale;
  const tiled: List<Print, 96> = prints.filter(({ shape, feather }) => shape(center) < feather + REACH / scale);
  if (tiled.length === 0) {
    return <Paper />;
  }
  return <Prints prints={tiled} scale={scale} />;
};

// --- The CPU ------------------------------------------------------------------

const TAU = 2 * Math.PI;
/** The golden angle: a turn, cut in the golden ratio. No two petals ever line up. */
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/**
 * How far a petal is from the heart, from 0 to 1, when it is `life` through
 * its life: `life ** SPREAD`. At 0.5, the petals would be spread evenly;
 * above, they have more room as they go out, and grow to fill it.
 */
const SPREAD = 0.64;

export const render = ({ time, mouse, width, height, scale }: RenderContext) => {
  const center = vec2(width / (2 * scale), height / (2 * scale));
  // Where the lens focuses, from 0 at the heart to 1 at the rim: where you
  // press, or sweeping back and forth.
  const focus = mouse.down
    ? Math.min(Math.hypot(mouse.x - center.x, mouse.y - center.y) / RADIUS, 1)
    : 0.55 + 0.35 * Math.sin(SWEEP * time);
  /** The edge of what is `r` from the heart, from 0 to 1: never thinner than a pixel. */
  const featherAt = (r: number) => Math.max(APERTURE * Math.abs(r - focus), 0.5 / scale);

  const prints: Print[] = PLATES.flatMap((plate) => {
    const ink = color(plate.ink);
    // How many petals the plate has grown so far. A petal keeps its number,
    // and its angle with it: the newest is 0, and the others count back.
    const grown = GROWTH * time + plate.ahead;
    const newest = Math.floor(grown);
    return Array.from({ length: PETALS }, (_, i): Print => {
      // From 0, in the heart, to 1, at the rim.
      const life = (i + grown - newest) / PETALS;
      const r = life ** SPREAD;
      const angle = GOLDEN * (i - newest + plate.ahead) + plate.spin * TAU * SPIN * time;
      const axis = vec2(Math.sin(angle), -Math.cos(angle));
      // The room a petal has: the ring it is on, shared between the petals on it.
      const room = RADIUS * Math.sqrt(((TAU * SPREAD) / PETALS) * life ** (2 * SPREAD - 1));
      const feather = featherAt(r);
      return {
        shape: petal({
          at: vec2(
            center.x + RADIUS * r * axis.x + MISPRINT * plate.slip[0],
            center.y + RADIUS * r * axis.y + MISPRINT * plate.slip[1],
          ),
          axis,
          halfWidth: plate.halfWidth * room,
          halfLength: plate.halfLength * room,
          heart: center,
          // An edge spreads on both sides: the hole is that much wider, and
          // no ink spreads into the heart.
          hole: HEART + feather,
        }),
        ink,
        // At the rim, a petal runs out of ink.
        density: DENSITY * Math.min(1, (1 - life) / 0.2),
        feather,
      };
    });
  });
  // A third plate prints the heart, in the hole the two others left.
  prints.push({
    shape: disc({ c: vec2(center.x - 0.5 * MISPRINT, center.y + MISPRINT), r: HEART }),
    ink: color(YELLOW),
    density: DENSITY,
    feather: featherAt(HEART / RADIUS),
  });

  // Pass one, per tile: which prints can reach it?
  const tiles = compute([Math.ceil(width / TILE), Math.ceil(height / TILE)], (tile) => (
    <Tile tile={tile} prints={prints} scale={scale} />
  ));
  // Pass two, per pixel: print what its tile kept.
  return compute([width, height], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
};
