// Bouquet: forty-eight flowers piled on each other, drawn back to front in
// flat colors, in two passes. Meadow asked a tile one question about a
// shape: can it reach me? A shape is a distance, and the distance at the
// center of a tile answers two more. If it is far enough inside, the shape
// covers the whole tile; if neither, its edge runs through it.
//
// A shape that covers a tile hides every drawing under it there. So a tile
// starts from the color of the frontmost drawing that covers it, and keeps
// only the edges in front of it. Most tiles keep none: they hand their pixels
// a flat color, and no pixel of theirs evaluates a shape. The picture is the
// same as drawing all 192 drawings in every pixel. The picture on the right
// shows what each tile picked.
//
// The drawings, and the `Drawings` that draws them, are Meadow's, from
// ./drawings.

import { color, compute, vec2, type Color, type List, type RenderContext, type Vec2, type Vec4 } from "@wcandillon/retine";

import { disc, Drawings, REACH, solid, TILE, type Drawing, type Shape } from "./drawings";
import { ring, scallop, type Petal } from "./flowers";

// --- Parameters (edit me) -----------------------------------------------------

const FLOWERS = 48;
/** How fast the flowers turn, in turns per second. Half of them turn the other way. */
const SPIN = 0.01;

const PAPER = color("#efeee8");
/** Each flower: its petals, where two petals overlap, its heart, and its center. */
const COLORS: [Color, Color, Color, Color][] = [
  ["#ff68d9", "#ff3399", "#ffc200", "#ff6a00"],
  ["#f01f25", "#b40709", "#ff9300", "#ffc200"],
  ["#0a5cff", "#0d4fdc", "#72bcfa", "#0d4fdc"],
  ["#ff9300", "#ff6a00", "#ffc200", "#f01f25"],
  ["#fffaf2", "#ff9ad5", "#ffc200", "#ff6a00"],
  ["#3893ff", "#0a5cff", "#fffaf2", "#ff3399"],
];

// --- Drawings -----------------------------------------------------------------

// The tiles rely on the promise a shape makes (see ./drawings): it never
// changes faster than `p` moves. Every shape here keeps it. A drawing's shade
// is a flat color, `solid`.

/** A ring of `count` petals around `c`, `r` long, turned by `turn` petals. */
const petals = ({ c, r, count, turn, shape }: { c: Vec2; r: number; count: number; turn: number; shape: Petal }): Shape => (p) => {
  "use gpu";
  return r * ring((p - c) / r, count, turn, shape).union;
};

/** Where two petals of the same ring overlap: the petal and the next one, intersected. */
const overlaps = ({ c, r, count, turn, shape }: { c: Vec2; r: number; count: number; turn: number; shape: Petal }): Shape => (p) => {
  "use gpu";
  return r * ring((p - c) / r, count, turn, shape).overlap;
};

/** A disc of radius `at` around `c`, with a ring of `count` lobes on its edge. */
const frill = ({ c, count, at, radius }: { c: Vec2; count: number; at: number; radius: number }): Shape => (p) => {
  "use gpu";
  return scallop(p - c, count, 0.5, at, radius);
};

// --- Two passes ---------------------------------------------------------------

// A tile is 16 by 16 pixels, and REACH pixels from its center to its corners
// and the edge. The scene is in units of a 1080p picture: `scale` turns them
// into pixels.

/** A tile that a drawing covers, with nothing in front of it but drawings that miss the tile. */
const Flat = ({ ink }: { ink: Vec4 }) => {
  "use gpu";
  return ink;
};

// Runs once per tile. Within the tile, a shape is no farther than REACH from
// its distance at the center: below -REACH, it covers every pixel; above
// REACH, it misses them all.
const Tile = ({ tile, drawings, scale }: { tile: Vec2; drawings: Drawing[]; scale: number }) => {
  "use gpu";
  const center = ((tile + 0.5) * TILE) / scale;
  // The frontmost drawing that covers the tile: the tile starts from its
  // color, which a solid shade gives anywhere.
  let ground = PAPER;
  let first = 0;
  for (let i = 0; i < drawings.length; i++) {
    const { shape, shade } = drawings[i];
    if (shape(center) * scale < -REACH) {
      ground = shade(center);
      first = i + 1;
    }
  }
  // In front of it, the drawings whose edge runs through the tile.
  const edges: List<Drawing, 32> = drawings.filter(({ shape }, i) => i >= first && shape(center) * scale < REACH);
  if (edges.length === 0) {
    return <Flat ink={ground} />;
  }
  return <Drawings drawings={edges} ground={ground} scale={scale} />;
};

// --- The CPU ------------------------------------------------------------------

/** A number from 0 to 1 for each `i`, always the same. */
const hash = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** The flowers, from the back to the front: where, how large, how many petals. Once, when the program loads. */
const BOUQUET = Array.from({ length: FLOWERS }, (_, i) => {
  const count = [5, 6, 6, 7, 8, 8, 10, 12][Math.floor(8 * hash(i + 0.3))];
  const at = 0.5 + 0.1 * hash(i + 0.4);
  return {
    x: 1920 * hash(i + 0.1),
    y: 1080 * hash(i + 0.2),
    // The ones in front are smaller.
    r: 260 - 150 * (i / FLOWERS) + 40 * hash(i + 0.5),
    count,
    shape: {
      at,
      halfWidth: Math.min(at * Math.sin(Math.PI / count) * (1.2 + 0.4 * hash(i + 0.6)), 0.3),
      halfLength: 1 - at,
      soft: 0,
      point: 0,
    },
    heart: 0.22 + 0.1 * hash(i + 0.7),
    lobes: [8, 10, 12, 16][Math.floor(4 * hash(i + 0.8))],
    spin: hash(i + 0.9) < 0.5 ? 1 : -1,
    colors: COLORS[i % COLORS.length],
  };
});

export const render = ({ time, width, height, scale }: RenderContext) => {
  // Each flower is four drawings: its petals, their overlaps, its heart, its center.
  const drawings: Drawing[] = BOUQUET.flatMap(({ x, y, r, count, shape, heart, lobes, spin, colors }) => {
    const c = vec2(x + (width / scale - 1920) / 2, y);
    const turn = SPIN * count * spin * time;
    const [ink, deep, middle, center] = colors.map(color);
    return [
      { shape: petals({ c, r, count, turn, shape }), shade: solid({ color: ink }) },
      { shape: overlaps({ c, r, count, turn, shape }), shade: solid({ color: deep }) },
      { shape: frill({ c, count: lobes, at: 0.75 * heart * r, radius: 0.25 * heart * r }), shade: solid({ color: middle }) },
      { shape: disc({ c, r: 0.08 * r }), shade: solid({ color: center }) },
    ];
  });
  // Pass one, per tile: what covers it, and which edges in front of that.
  const tiles = compute([Math.ceil(width / TILE), Math.ceil(height / TILE)], (tile) => (
    <Tile tile={tile} drawings={drawings} scale={scale} />
  ));
  // Pass two, per pixel: draw what its tile kept.
  const image = compute([width, height], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return { "What the pixels draw": image, "What each tile picked": tiles };
};
