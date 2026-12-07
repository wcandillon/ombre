// Forked from https://compute.toys/view/1581

import {
  abs,
  clamp,
  compute,
  cos,
  dot,
  f32,
  floor,
  length,
  max,
  min,
  mix,
  mod,
  pow,
  sin,
  u32,
  vec2,
  vec3,
  vec4,
  type Grid,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

// Peter de Jong's attractor. A point (x, y) goes to
// (sin(a y) - cos(b x), sin(c x) - cos(d y)), again and again, and the picture
// shows how often it lands on each pixel. a, b, c and d change slowly, and the
// picture with them.
//
// The original scatters: 16 million points per frame, and each one adds to the
// pixel it lands on, with an atomic add. Here, a pass only writes its own
// cell, so the pixels gather instead: the points are sorted, and each pixel
// looks up the ones around it. A frame can afford half a million of them.
//
// So each point is drawn as a stroke, not as a dot. The points next to it on
// the attractor are on a curve, that every step stretches, turns and bends.
// The point follows the direction of that curve and how much it bends, all
// along its way, and the stroke is a piece of it: it stands for the points
// that would have landed there.
//
// A frame goes like this:
//
// 1. Every cell of a grid is a point: it starts at random, takes its steps,
//    and keeps where it lands and the curve it is on.
// 2. The points are sorted by tile, a square of a few pixels, with a merge
//    sort: runs of 1 are merged into runs of 2, then 4... one pass per
//    doubling. Each cell finds, by a binary search, which of the two runs its
//    point comes from. What is sorted is the number of each point.
// 3. The points are put in that order, and each tile finds where its points
//    start in it, with one more binary search.
// 4. Each pixel adds up the strokes of the tiles around it.
//
// A little of the frames before is kept, for the grain that is left.

// --- Parameters (edit me) -----------------------------------------------------

/** How fast a, b, c and d change, from 0 to 10: 3.33 more is ten times faster. */
const ANIMATION_SPEED = 4.5;
/** Where they start. */
const TIME_OFFSET = 473.267;
/** The points of a frame are a grid: their number is a power of two. */
const WIDTH = 1024;
const HEIGHT = 512;
/** Half the length of a stroke, in pixels: 1 or more. */
const LENGTH = 7;
/** Half its width, in pixels. */
const THICKNESS = 1;
/**
 * How much a stroke turns from its middle to its end, at most, in radians:
 * it is shorter where the curve bends more.
 */
const BEND = 0.5;
/** How much of the frames before is kept. */
const ACCUMULATION = 0.7;
/**
 * The side of the largest square the strokes are drawn in: a picture higher
 * than this is scaled up from it.
 */
const MAX_RESOLUTION = 1024;

// --- The attractor --------------------------------------------------------------

/** Steps a point takes before it counts: by then it is on the attractor. */
const PRERUN = 32;
const POINTS = WIDTH * HEIGHT;
/** The side of a tile, in pixels. */
const TILE = 4;

/** a, b, c and d. */
interface Attractor {
  a: number;
  b: number;
  c: number;
  d: number;
}

const step = (p: Vec2, k: Attractor) => {
  "use gpu";
  return vec2(sin(k.a * p.y) - cos(k.b * p.x), sin(k.c * p.x) - cos(k.d * p.y));
};

/** The curve through a point: its direction there, and how much it turns per unit of length. */
interface Curve {
  along: Vec2;
  bend: number;
}

/**
 * What a step makes of the curve through `p`: another curve, through where
 * `p` lands.
 */
const carry = (curve: Curve, p: Vec2, k: Attractor) => {
  "use gpu";
  const w = curve.along;
  // Where a step sends the points next to `p`, along x and along y.
  const dx = vec2(k.b * sin(k.b * p.x), k.c * cos(k.c * p.x));
  const dy = vec2(k.a * cos(k.a * p.y), k.d * sin(k.d * p.y));
  const to = dx * w.x + dy * w.y;
  const far = max(length(to), 1e-10);
  // A step bends a straight line, and changes the bend the curve had.
  const bent = vec2(
    k.b * k.b * cos(k.b * p.x) * w.x * w.x - k.a * k.a * sin(k.a * p.y) * w.y * w.y,
    k.d * k.d * cos(k.d * p.y) * w.y * w.y - k.c * k.c * sin(k.c * p.x) * w.x * w.x,
  );
  const turned = curve.bend * (dx.x * dy.y - dx.y * dy.x);
  curve.bend = clamp(
    (to.x * bent.y - to.y * bent.x + turned) / (far * far * far),
    -1e6,
    1e6,
  );
  // A step that flattens the curve to a point leaves no direction: any will do.
  curve.along = far > 1e-10 ? to / far : vec2(1, 0);
};

/** Three random numbers between 0 and 1, from three whole numbers (PCG3D). */
const random = (a: u32, b: u32, c: u32) => {
  "use gpu";
  let x: u32 = a * 1664525 + 1013904223;
  let y: u32 = b * 1664525 + 1013904223;
  let z: u32 = c * 1664525 + 1013904223;
  x += y * z;
  y += z * x;
  z += x * y;
  x ^= x >> 16;
  y ^= y >> 16;
  z ^= z >> 16;
  x += y * z;
  y += z * x;
  z += x * y;
  return vec3(f32(x), f32(y), f32(z)) / 4294967295;
};

/** The cell holding entry `i` of a grid `width` cells wide, row by row. */
const cellOf = (i: number, width: number) => {
  "use gpu";
  return vec2(mod(i, width), floor(i / width));
};

// --- The passes -----------------------------------------------------------------

/** A stroke: a point of the attractor on the picture, and a piece of the curve it is on. */
interface Stroke {
  /** Where the point is, in pixels. */
  at: Vec2;
  /** The direction of the curve there. */
  along: Vec2;
  /** How much it turns, in radians per pixel. */
  bend: number;
  /** Half the length of the stroke, in pixels. */
  reach: number;
  /** How far the last step took the point along x and y: its color. */
  moved: Vec2;
}

/** 1. The strokes, one per cell: other points every frame. */
const scatter = (k: Attractor, resolution: number, frame: number) =>
  compute([WIDTH, HEIGHT], (cell): Stroke => {
    "use gpu";
    const start = random(u32(cell.x), u32(cell.y), u32(frame));
    let p = vec2(sin(6.28 * start.x), sin(6.28 * start.y)) * 2;
    const curve = { along: vec2(1, 0), bend: 0 };
    for (let i = 0; i < PRERUN; i++) {
      carry(curve, p, k);
      p = step(p, k);
    }
    carry(curve, p, k);
    const q = step(p, k);
    // The attractor fits in a square of side 4: it is drawn a little smaller
    // than the picture, and upside down like the original.
    const scale = 0.25 * 0.96 * resolution;
    const bend = -curve.bend / scale;
    return {
      at: vec2(q.x, -q.y) * scale + 0.5 * resolution,
      along: vec2(curve.along.x, -curve.along.y),
      bend: clamp(bend, -BEND, BEND),
      reach: clamp(BEND / max(abs(bend), 1e-9), 1, LENGTH),
      moved: abs(q - p),
    };
  });

/** 2. What is sorted: the tile of each stroke, and its number. */
const keys = (strokes: Grid<Stroke>, tiles: number) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const tile = floor(strokes.at(cell).at / TILE);
    return vec2(tile.x + tile.y * tiles, cell.x + cell.y * WIDTH);
  });

/**
 * 2. One step of the sort: runs of `run` sorted points are merged two by two.
 * Each cell finds by a binary search how many of the points before it in the
 * merged run come from the first run: then it knows which point is its own.
 */
const merge = (sorted: Grid<Vec2>, run: number) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const i = cell.x + cell.y * WIDTH;
    const begin = floor(i / (2 * run)) * 2 * run;
    const rank = i - begin;
    let low = max(0, rank - run);
    let high = min(rank, run);
    while (low < high) {
      const middle = floor((low + high) / 2);
      const a = sorted.at(cellOf(begin + middle, WIDTH)).x;
      const b = sorted.at(cellOf(begin + run + rank - 1 - middle, WIDTH)).x;
      if (a <= b) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    const a = sorted.at(cellOf(begin + low, WIDTH));
    const b = sorted.at(cellOf(begin + run + rank - low, WIDTH));
    return low < run && (rank - low >= run || a.x <= b.x) ? a : b;
  });

/** 3. The strokes, in the order of the sort. */
const order = (strokes: Grid<Stroke>, sorted: Grid<Vec2>) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    return strokes.at(cellOf(sorted.at(cell).y, WIDTH));
  });

/** 3. Where the strokes of each tile start, in that order. */
const index = (sorted: Grid<Vec2>, tiles: number) =>
  compute([tiles, tiles], (tile) => {
    "use gpu";
    const key = tile.x + tile.y * tiles;
    let low = 0;
    let high = POINTS;
    while (low < high) {
      const middle = floor((low + high) / 2);
      if (sorted.at(cellOf(middle, WIDTH)).x < key) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  });

/** Where the strokes of tile `i` start: after the last tile, where they all end. */
const startOf = (starts: Grid<number>, i: number) => {
  "use gpu";
  const tiles = starts.size.x;
  return i < tiles * tiles ? starts.at(cellOf(i, tiles)) : POINTS;
};

/**
 * 4. The picture, as numbers: each pixel adds up the strokes that cover it,
 * among those of the tiles at most `around` away from its own. A stroke
 * weighs 1 in all, most of it along its middle. The frames before are blended
 * in: `kept` is their weight.
 */
const gather = (
  strokes: Grid<Stroke>,
  starts: Grid<number>,
  history: Grid<Vec4>,
  kept: number,
  around: number,
) =>
  compute([history.width, history.height], (pixel) => {
    "use gpu";
    const tiles = starts.size.x;
    const center = pixel + 0.5;
    const tile = floor(center / TILE);
    let sum = vec3(0);
    for (
      let row = max(tile.y - around, 0);
      row <= min(tile.y + around, tiles - 1);
      row++
    ) {
      // The tiles of a row follow each other in the sorted strokes.
      const first = row * tiles + max(tile.x - around, 0);
      const last = row * tiles + min(tile.x + around, tiles - 1);
      const end = startOf(starts, last + 1);
      for (let i = startOf(starts, first); i < end; i++) {
        const stroke = strokes.at(cellOf(i, WIDTH));
        const d = center - stroke.at;
        const along = dot(d, stroke.along);
        // How far the pixel is from the curve: a parabola, this close to the point.
        const across =
          d.y * stroke.along.x -
          d.x * stroke.along.y -
          0.5 * stroke.bend * along * along;
        const weight =
          (max(1 - abs(along) / stroke.reach, 0) *
            max(1 - abs(across) / THICKNESS, 0)) /
          (stroke.reach * THICKNESS);
        sum += vec3(stroke.moved, 1) * weight;
      }
    }
    return (vec4(sum, 0) + history.at(pixel) * kept) / (1 + kept);
  });

const clear = (resolution: number) =>
  compute([resolution, resolution], () => {
    "use gpu";
    return vec4(0);
  });

/** Reads a grid between its cells: the four around `at`, blended. */
const sample = (grid: Grid<Vec4>, at: Vec2) => {
  "use gpu";
  const q = at - 0.5;
  const i = floor(q);
  const f = q - i;
  return mix(
    mix(grid.at(i), grid.at(i + vec2(1, 0)), f.x),
    mix(grid.at(i + vec2(0, 1)), grid.at(i + vec2(1, 1)), f.x),
    f.y,
  );
};

/**
 * The picture, `width` by `height` pixels: red is how far the points that
 * landed on a pixel moved along x, green along y, and blue how many they are.
 * The square of strokes is in the middle, as high as the picture, and black on
 * its sides. The original writes linear light, that its screen encodes: the
 * last power does that here.
 */
const show = (counts: Grid<Vec4>, width: number, height: number) =>
  compute([width, height], (pixel) => {
    "use gpu";
    const resolution = counts.size.x;
    const at = ((pixel + 0.5 - vec2(0.5 * (width - height), 0)) * resolution) / height;
    if (at.x < 0 || at.x > resolution) {
      return vec4(0, 0, 0, 1);
    }
    const h = sample(counts, at);
    // 1 where the points land as often as if they were spread evenly.
    const density = h.xyz * ((resolution * resolution) / POINTS);
    const color = pow(density / 8, vec3(1.5));
    return vec4(pow(color, vec3(1 / 2.2)), 1);
  });

// --- The CPU --------------------------------------------------------------------

// The picture stays on the GPU, from one frame to the next.
let counts: Grid<Vec4> | undefined;
// The weight of the frames before in it.
let weight = 0;

export const render = ({ time, frame, width, height }: RenderContext) => {
  // The attractor fits in a square: it is drawn as high as the picture.
  const resolution = Math.min(height, MAX_RESOLUTION);
  if (!counts || counts.width !== resolution) {
    counts = clear(resolution);
    weight = 0;
  }
  // The original moves on by this much every frame, 60 times a second.
  const t = TIME_OFFSET + time * 60 * 10 ** (ANIMATION_SPEED / 3.33 - 5);
  const attractor = {
    a: 4 * Math.sin(t * 1.03),
    b: 4 * Math.sin(t * 1.07),
    c: 4 * Math.sin(t * 1.09),
    d: 4 * Math.sin(t * 1.13),
  };
  const tiles = Math.ceil(resolution / TILE);
  // How far a stroke reaches from its point, in tiles: its end is off to the
  // side when it bends.
  const around = Math.ceil(
    Math.hypot(LENGTH, (LENGTH * BEND) / 2 + THICKNESS) / TILE,
  );
  const strokes = scatter(attractor, resolution, frame);
  let sorted = keys(strokes, tiles);
  for (let run = 1; run < POINTS; run *= 2) {
    sorted = merge(sorted, run);
  }
  const kept = ACCUMULATION * weight;
  weight = 1 + kept;
  counts = gather(
    order(strokes, sorted),
    index(sorted, tiles),
    counts,
    kept,
    around,
  );
  return show(counts, width, height);
};
