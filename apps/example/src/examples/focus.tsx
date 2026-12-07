import {
  abs,
  color,
  compute,
  cos,
  exp,
  length,
  max,
  min,
  mix,
  saturate,
  sin,
  sqrt,
  useCompute,
  vec2,
  vec4,
  type Color,
  type List,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

import { fold, lens } from "./flowers";

// Focus: Meadow's flowers, seen from the grass, through a lens. Far flowers
// are small, up by the horizon; near ones are large, at the bottom. Press to
// focus where you point; otherwise the focus sweeps through the meadow.
//
// Three passes, and a closure in each. The first runs once per tile, and
// keeps the drawings that reach it. The second runs once per pixel, and draws
// them: a color, and its depth. The third runs once per pixel too, and
// blurs the picture of the second, by a Gaussian as wide as the lens says for
// each depth. The lens is a closure: its focus and its aperture are bound on
// the CPU, every frame, and it is called on the GPU, in the third pass.

// --- Parameters (edit me) -----------------------------------------------------

const FLOWERS = 120;
/** How blurred the nearest flowers are when the lens focuses on the horizon: a standard deviation, in units of the scene. */
const APERTURE = 16;

const SKY: Color = "#72bcfa";
const GRASS: Color = "#008856";
/** Each flower: its petals, from the heart out, and its heart. */
const COLORS: [Color, Color, Color][] = [
  ["#ff3399", "#ff9ad5", "#ffc200"],
  ["#0a5cff", "#72bcfa", "#ffc200"],
  ["#ff6a00", "#ffc200", "#f01f25"],
  ["#f01f25", "#ff68d9", "#ffc200"],
  ["#fffaf2", "#fffaf2", "#ff9300"],
];

// --- Depth --------------------------------------------------------------------

// The meadow in perspective: a point `z` away is drawn `FOCAL / z` below the
// horizon, and as large as `1 / z`. What a lens blurs is not `z` but how near
// a point is, `1 / z`: here, its depth. It runs from 0, at the horizon, to 1,
// at the bottom of the picture, and down the picture in a straight line.
const HORIZON = 90;
const FOCAL = 990;

/** The depth of the ground at height `y`; the sky is at 0. */
const depthAt = (y: number) => {
  "use gpu";
  return max((y - HORIZON) / FOCAL, 0);
};

// --- Drawings -----------------------------------------------------------------

type Shape = (p: Vec2) => number;
type Shade = (p: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
  /** How near it is: 0 at the horizon, 1 at the bottom of the picture. */
  near: number;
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

// --- The lens -----------------------------------------------------------------

/** How blurred a depth is: a standard deviation, in units of the scene. */
type Focus = (depth: number) => number;

/** A lens focused at depth `at`: the farther from it, nearer or farther, the more blurred. */
const camera = ({ at, aperture }: { at: number; aperture: number }): Focus => (depth) => {
  "use gpu";
  return aperture * abs(depth - at);
};

// --- Passes one and two: Meadow's ------------------------------------------------

// A tile is 16 by 16 pixels. The scene is in units of a 1080p picture:
// `scale` turns them into pixels.
const TILE = 16;

/** Can this shape reach this tile? Its distance at the center of the tile says so. */
const touches = (shape: Shape, tile: Vec2, scale: number) => {
  "use gpu";
  return shape(((tile + 0.5) * TILE) / scale) * scale < TILE * 0.7072 + 0.5;
};

// Pass two, per pixel: a color, and in its last component, a depth.
interface Land {
  sky: Vec4;
  grass: Vec4;
  scale: number;
}

/** The sky above the horizon, the grass below. */
const land = (q: Vec2, sky: Vec4, grass: Vec4) => {
  "use gpu";
  return q.y < HORIZON ? sky.xyz : grass.xyz;
};

const Grass = ({ sky, grass, scale }: Land) => {
  "use gpu";
  const { p } = useCompute();
  const q = p / scale;
  return vec4(land(q, sky, grass), depthAt(q.y));
};

const Drawings = ({ drawings, sky, grass, scale }: Land & { drawings: Drawing[] }) => {
  "use gpu";
  const { p } = useCompute();
  const q = p / scale;
  let dst = land(q, sky, grass);
  let depth = depthAt(q.y);
  // From the farthest to the nearest: what covers a pixel last is in front.
  for (const { shape, shade, near } of drawings) {
    const k = saturate(0.5 - shape(q) * scale);
    dst = mix(dst, shade(q).xyz, k);
    depth = mix(depth, near, k);
  }
  return vec4(dst, depth);
};

// Pass one, per tile: which drawings can reach it?
const Tile = ({ tile, drawings, sky, grass, scale }: Land & { tile: Vec2; drawings: Drawing[] }) => {
  "use gpu";
  const tiled: List<Drawing, 32> = drawings.filter(({ shape }) => touches(shape, tile, scale));
  if (tiled.length === 0) {
    return <Grass sky={sky} grass={grass} scale={scale} />;
  }
  return <Drawings drawings={tiled} sky={sky} grass={grass} scale={scale} />;
};

// --- Pass three: through the lens ---------------------------------------------

/** The samples of a pixel's blur, on a spiral that fills its disc evenly. */
const TAPS = 96;
const GOLDEN = 2.399963;

/** How blurred a depth is, in pixels: never less than half of one. */
const blurOf = (focus: Focus, depth: number, scale: number) => {
  "use gpu";
  return max(focus(depth) * scale, 0.5);
};

/** A Gaussian of standard deviation `sigma`, `r` from its center, over the area it spreads over. */
const gaussian = (r: number, sigma: number) => {
  "use gpu";
  return exp(-(r * r) / (2 * sigma * sigma)) / (sigma * sigma);
};

// --- The CPU ------------------------------------------------------------------

/** A number from 0 to 1 for each `i`, always the same. */
const hash = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export const render = ({ time, mouse, width, height, scale }: RenderContext) => {
  const span = width / scale;
  // The flowers, from the farthest to the nearest, sown evenly down the
  // picture, a little past its bottom. Each is two drawings: its petals, then
  // its heart.
  const flowers = Array.from({ length: FLOWERS }, (_, i) => {
    const near = 0.05 + 1.1 * hash(i);
    const r = 140 * near;
    const c = vec2(hash(i + 1) * (span + 2 * r) - r, HORIZON + FOCAL * near - 0.5 * r);
    const turn = 0.05 * Math.sin(0.8 * time + 6 * hash(i + 2));
    const [inner, outer, heart] = COLORS[i % COLORS.length].map(color);
    return { near, c, r, turn, petals: 5 + (i % 4), inner, outer, heart };
  }).sort((a, b) => a.near - b.near);
  const drawings: Drawing[] = flowers.flatMap(({ near, c, r, turn, petals, inner, outer, heart }) => [
    { shape: flower({ c, r, petals, turn }), shade: radial({ c, r, inner, outer }), near },
    { shape: disc({ c, r: 0.22 * r }), shade: solid({ color: heart }), near },
  ]);
  const sky = color(SKY);
  const grass = color(GRASS);

  // Where the lens focuses: where you press, or sweeping back and forth
  // through the meadow.
  const at = mouse.down
    ? Math.min(Math.max((mouse.y - HORIZON) / FOCAL, 0), 1)
    : 0.45 + 0.3 * Math.sin(0.35 * time);
  const focus = camera({ at, aperture: APERTURE });
  // How far the blur of what is in front can reach, in pixels: where a pixel
  // looks for it.
  const reach = 1.5 * APERTURE * scale;

  // Pass one, per tile: which drawings can reach it?
  const tiles = compute([Math.ceil(width / TILE), Math.ceil(height / TILE)], (tile) => (
    <Tile tile={tile} drawings={drawings} sky={sky} grass={grass} scale={scale} />
  ));
  // Pass two, per pixel: draw what its tile kept, every flower sharp.
  const sharp = compute([width, height], (p) => {
    "use gpu";
    // The pass renders the element, and keeps what its component returns: a
    // Vec4. TypeScript only sees the element.
    return tiles.at(p / TILE) as unknown as Vec4;
  });
  // Pass three, per pixel: through the lens.
  const image = compute([width, height], (p) => {
    "use gpu";
    const here = sharp.at(p);
    const sigma = blurOf(focus, here.w, scale);
    // What is in front can blur over this pixel, even where it is in focus:
    // the disc of samples grows to the widest blur around it.
    let widest = sigma;
    for (let i = 0; i < 8; i++) {
      const a = (i * 2 * Math.PI) / 8;
      const there = sharp.at(p + reach * vec2(cos(a), sin(a)));
      if (there.w > here.w) {
        widest = max(widest, blurOf(focus, there.w, scale));
      }
    }
    // Past two and a half standard deviations, a Gaussian is all but zero.
    const radius = 2.5 * widest;
    // The area each sample stands for: the pixel itself stands for one.
    const area = (Math.PI * radius * radius) / TAPS;
    let sum = here.xyz * gaussian(0, sigma);
    let total = gaussian(0, sigma);
    for (let i = 0; i < TAPS; i++) {
      const r = radius * sqrt((i + 0.5) / TAPS);
      const a = i * GOLDEN;
      const there = sharp.at(p + r * vec2(cos(a), sin(a)));
      // Each sample spreads over its own blur. What is behind this pixel
      // cannot spread over it more than this pixel is blurred.
      let spread = blurOf(focus, there.w, scale);
      if (there.w < here.w) {
        spread = min(spread, sigma);
      }
      const w = area * gaussian(r, spread);
      sum += there.xyz * w;
      total += w;
    }
    return vec4(sum / total, 1);
  });
  return { "Through the lens": image, "Every flower sharp": sharp };
};
