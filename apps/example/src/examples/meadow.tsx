import {
  color,
  compute,
  length,
  mix,
  saturate,
  useCompute,
  vec2,
  type Color,
  type List,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

import { fold, lens } from "./flowers";

// Meadow: sixty flowers drifting in the wind, in two passes. The first runs
// once per tile of 16 by 16 pixels, and keeps the drawings that can reach the
// tile; the second runs once per pixel, and draws only what its tile kept. A
// tile that nothing reaches does not hand its pixels an empty loop: it hands
// them another component, `Grass`.
//
// The drawings are Hello World's: a shape and a shade, two closures made on
// the CPU. The picture on the right shows what each tile picked.

// --- Parameters (edit me) -----------------------------------------------------

const FLOWERS = 60;
/** How fast the wind carries the flowers, in units of the scene per second. */
const WIND = 60;

const GRASS: Color = "#008856";
/** Each flower: its petals, from the heart out, and its heart. */
const COLORS: [Color, Color, Color][] = [
  ["#ff3399", "#ff9ad5", "#ffc200"],
  ["#0a5cff", "#72bcfa", "#ffc200"],
  ["#ff6a00", "#ffc200", "#f01f25"],
  ["#f01f25", "#ff68d9", "#ffc200"],
  ["#fffaf2", "#fffaf2", "#ff9300"],
];

// --- Drawings -----------------------------------------------------------------

type Shape = (p: Vec2) => number;
type Shade = (p: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
}

/** `petals` lenses around `c`, `r` long, turned by `turn` petals. */
const flower = ({ c, r, petals, turn }: { c: Vec2; r: number; petals: number; turn: number }): Shape => (p) => {
  "use gpu";
  return r * lens(fold((p - c) / r, petals, turn), 0.5, 0.28, 0.5, 0);
};

const disc = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

/** From `inner` at `c` to `outer` at `r` from it. */
const radial = ({ c, r, inner, outer }: { c: Vec2; r: number; inner: Vec4; outer: Vec4 }): Shade => (p) => {
  "use gpu";
  return mix(inner, outer, saturate(length(p - c) / r));
};

const solid = ({ color }: { color: Vec4 }): Shade => () => {
  "use gpu";
  return color;
};

// --- Two passes ---------------------------------------------------------------

// A tile is 16 by 16 pixels. The scene is in units of a 1080p picture:
// `scale` turns them into pixels.
const TILE = 16;

/** Can this shape reach this tile? Its distance at the center of the tile says so. */
const touches = (shape: Shape, tile: Vec2, scale: number) => {
  "use gpu";
  return shape(((tile + 0.5) * TILE) / scale) * scale < TILE * 0.7072 + 0.5;
};

const Grass = ({ grass }: { grass: Vec4 }) => {
  "use gpu";
  return grass;
};

const Drawings = ({ drawings, grass, scale }: { drawings: Drawing[]; grass: Vec4; scale: number }) => {
  "use gpu";
  const { p } = useCompute();
  const q = p / scale;
  let dst = grass;
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(q), saturate(0.5 - shape(q) * scale));
  }
  return dst;
};

// Runs once per tile. It returns an element, not a color: the rest of the
// program for this tile, with the drawings it kept.
const Tile = ({ tile, drawings, grass, scale }: { tile: Vec2; drawings: Drawing[]; grass: Vec4; scale: number }) => {
  "use gpu";
  const tiled: List<Drawing, 32> = drawings.filter(({ shape }) => touches(shape, tile, scale));
  if (tiled.length === 0) {
    return <Grass grass={grass} />;
  }
  return <Drawings drawings={tiled} grass={grass} scale={scale} />;
};

// --- The CPU ------------------------------------------------------------------

/** A number from 0 to 1 for each `i`, always the same. */
const hash = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export const render = ({ time, width, height, scale }: RenderContext) => {
  const span = width / scale + 300;
  // Each flower is two drawings: its petals, then its heart.
  const drawings: Drawing[] = Array.from({ length: FLOWERS }, (_, i) => {
    const r = 40 + 90 * hash(i) * hash(i + 7);
    const x = (((hash(i + 1) * span + WIND * (0.6 + 0.4 * hash(i + 3)) * time) % span) + span) % span - 150;
    const y = 1080 * hash(i + 2) + 20 * Math.sin(time + 6 * hash(i + 4));
    const c = vec2(x, y);
    const [inner, outer, heart] = COLORS[i % COLORS.length].map(color);
    return [
      {
        shape: flower({ c, r, petals: 5 + (i % 4), turn: 0.3 * time * (hash(i + 5) - 0.5) }),
        shade: radial({ c, r, inner, outer }),
      },
      { shape: disc({ c, r: 0.22 * r }), shade: solid({ color: heart }) },
    ];
  }).flat();
  const grass = color(GRASS);
  // Pass one, per tile: which drawings can reach it?
  const tiles = compute([Math.ceil(width / TILE), Math.ceil(height / TILE)], (tile) => (
    <Tile tile={tile} drawings={drawings} grass={grass} scale={scale} />
  ));
  // Pass two, per pixel: draw what its tile kept.
  const image = compute([width, height], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return { "What the pixels draw": image, "What each tile picked": tiles };
};
