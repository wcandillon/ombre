// Meadow: sixty flowers in the grass, swaying as a breeze goes by, in two
// passes. The first runs once per tile of 16 by 16 pixels, and keeps the
// drawings that can reach the tile; the second runs once per pixel, and draws
// only what its tile kept. A tile that nothing reaches does not hand its
// pixels an empty loop: it hands them another component, `Grass`.
//
// The drawings are Hello World's, from ./drawings: a shape and a shade, two
// closures made on the CPU, and `Drawings`, which draws them. Here a petal is
// folded along its middle, like paper: one half in the light, the other a
// shade darker. The picture on the right shows what each tile picked.

import {
  abs,
  atan2,
  color,
  compute,
  length,
  min,
  mix,
  round,
  saturate,
  sin,
  vec2,
  type Color,
  type List,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

import { disc, Drawings, solid, TILE, touches, type Drawing, type Shade, type Shape } from "./drawings";
import { ring, TAU } from "./flowers";

// --- Parameters (edit me) -----------------------------------------------------

const FLOWERS = 60;
/** How far the breeze pushes a flower, in units of the scene. */
const SWAY = 14;
/** How fast the breeze goes by, in radians per second. */
const BREEZE = 0.5;
/** How fast the flowers turn, in turns per second. Half of them turn the other way. */
const SPIN = 0.008;

const GRASS = color("#008856");
/** Each flower: the light half of its petals, the dark half, and its heart. */
const COLORS: [Color, Color, Color][] = [
  ["#ff68d9", "#ff3399", "#ffc200"],
  ["#fffaf2", "#ff9ad5", "#ffc200"],
  ["#ffc200", "#ff9300", "#f01f25"],
  ["#ff9300", "#ff6a00", "#ffc200"],
  ["#f01f25", "#b40709", "#ffc200"],
  ["#72bcfa", "#3893ff", "#fffaf2"],
];

// --- Flowers ------------------------------------------------------------------

/** `count` petals around `c`, `r` long, turned by `turn` petals. A petal is a lens. */
const flower = ({ c, r, count, turn, halfWidth }: { c: Vec2; r: number; count: number; turn: number; halfWidth: number }): Shape => (p) => {
  "use gpu";
  return r * ring((p - c) / r, count, turn, { at: 0.5, halfWidth, halfLength: 0.5, soft: 0, point: 0 }).union;
};

/**
 * The petals of a flower around `c`, folded along their middle: `light` on
 * one side of the fold, `dark` on the other. `px` is pixels per unit: the
 * fold is one pixel wide.
 */
const folded = ({ c, count, turn, light, dark, px }: { c: Vec2; count: number; turn: number; light: Vec4; dark: Vec4; px: number }): Shade => (p) => {
  "use gpu";
  const q = p - c;
  const slice = TAU / count;
  const a = atan2(q.x, -q.y) / slice - turn;
  // Across a petal: 0 on its fold, ±0.5 where it meets the next one.
  const side = a - round(a);
  // The distance to the nearest line between two halves.
  const d = length(q) * sin(min(abs(side), 0.5 - abs(side)) * slice);
  return mix(dark, light, saturate(0.5 + (side < 0 ? -d : d) * px));
};

// --- Two passes ---------------------------------------------------------------

const Grass = () => {
  "use gpu";
  return GRASS;
};

// Runs once per tile. It returns an element, not a color: the rest of the
// program for this tile, with the drawings it kept. The scene is in units of
// a 1080p picture: `scale` turns them into pixels.
const Tile = ({ tile, drawings, scale }: { tile: Vec2; drawings: Drawing[]; scale: number }) => {
  "use gpu";
  const tiled: List<Drawing, 32> = drawings.filter(({ shape }) => touches(shape, tile, scale));
  if (tiled.length === 0) {
    return <Grass />;
  }
  return <Drawings drawings={tiled} ground={GRASS} scale={scale} />;
};

// --- The CPU ------------------------------------------------------------------

/** A number from 0 to 1 for each `i`, always the same. */
const hash = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * Where the flowers grow, the largest first: each one where it has the most
 * room, of forty places picked at random. Once, when the program loads.
 */
const MEADOW = (() => {
  const sown: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < FLOWERS; i++) {
    const r = 44 + 84 * (1 - i / FLOWERS) ** 2.5;
    let best = { x: 0, y: 0, r };
    let most = -Infinity;
    for (let k = 0; k < 40; k++) {
      const x = 1920 * hash(40 * i + k);
      const y = 1080 * hash(40 * i + k + 0.5);
      const room = Math.min(...sown.map((other) => Math.hypot(other.x - x, other.y - y) - other.r)) - r;
      if (room > most) {
        most = room;
        best = { x, y, r };
      }
    }
    sown.push(best);
  }
  return sown;
})();

export const render = ({ time, width, height, scale }: RenderContext) => {
  // Each flower is two drawings: its petals, then its heart.
  const drawings: Drawing[] = MEADOW.flatMap(({ x, y, r }, i) => {
    // The breeze: two slow waves across the meadow. Each flower sways as they go by.
    const wave =
      Math.sin(x / 300 + y / 900 - BREEZE * time) + 0.5 * Math.sin(x / 170 - y / 500 - 1.6 * BREEZE * time + 2);
    const c = vec2(x + SWAY * wave, y + 0.3 * SWAY * wave);
    const count = [5, 6, 6, 8, 8, 10][Math.floor(6 * hash(i + 3))];
    const turn = count * ((i % 2 ? -1 : 1) * SPIN * time + hash(i + 9));
    // As wide as the petals can be before they overlap, or a little less.
    const halfWidth = Math.min(0.5 * Math.tan(Math.PI / count) * (0.75 + 0.5 * hash(i + 4)), 0.34);
    const [light, dark, heart] = COLORS[i % COLORS.length].map(color);
    return [
      {
        shape: flower({ c, r, count, turn, halfWidth }),
        shade: folded({ c, count, turn, light, dark, px: scale }),
      },
      { shape: disc({ c, r: 0.16 * r }), shade: solid({ color: heart }) },
    ];
  });
  // Pass one, per tile: which drawings can reach it?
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
