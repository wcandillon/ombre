// Forked from https://compute.toys/view/13

import {
  clamp,
  compute,
  cos,
  dot,
  floor,
  fract,
  max,
  min,
  mix,
  mod,
  pow,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
  type Grid,
  type RenderContext,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

// The Buddhabrot: every point c whose orbit z -> z² + c escapes leaves a trace
// of every point its orbit went through. Short orbits are white, long ones
// red. The picture turns, slowly, from the plane of z to the plane of c.
//
// The original scatters: each orbit adds one to every pixel it goes through,
// with an atomic add, and the picture fades a little every frame. Here, a pass
// only writes its own cell, so the adding up is turned around, and a frame
// goes like this:
//
// 1. Every sample (8 per pixel, as in the original) follows its orbit until it
//    escapes, and keeps how long that took.
// 2. The samples go in groups of 16. Each group draws 16 points, evenly, among
//    all the points its orbits went through, and gives each the weight of
//    those it stands for. A point is a pixel, a color (how long its orbit is),
//    and a weight: 8 points per pixel in all.
// 3. The points are sorted by pixel, with a merge sort: runs of 1 are merged
//    into runs of 2, then 4... one pass per doubling. Each cell finds, by a
//    binary search, which of the two runs its point comes from.
// 4. Each pixel finds where its points start and end in the sorted list, with
//    two more binary searches, and adds up their weights. That is the atomic
//    add of the original: the pixel gathers what the orbits scattered.
//
// That draws far fewer points per frame than the original adds up, so the
// picture fades slower to hold more of them, and is scaled to be as bright.
// It is a little grainier.

// --- Parameters (edit me) -----------------------------------------------------

/** Samples per pixel per frame, as in the original. */
const SAMPLES = 8;
/** An orbit that has not escaped after this many steps never will. */
const MAX_ITERATIONS = 2500;
/** Orbits shorter than this count in blue, green and red; then up to `LONG` in green and red; then in red. */
const SHORT = 25;
const LONG = 250;
/** How much of the plane the picture shows, around 0. */
const ZOOM = 1.5;
/** How fast the picture turns from the plane of z to the plane of c, in radians per second. */
const SPEED = 0.3;
/** How much of its counts the original keeps from one frame to the next. */
const FADE = 0.7;
/** How much of them is kept here: more, since fewer points are drawn. */
const DECAY = 0.9;
/** The original's tone curve: counts are divided by this. */
const EXPOSURE = 3e3;

// --- The sampling -------------------------------------------------------------

/** Points drawn per pixel per frame: every one of them is sorted. */
const POINTS = 8;
/** Points drawn by a group of samples. */
const PICKS = 16;
/** Samples in a group: as many as it takes for the totals to match. */
const GROUP = (SAMPLES * PICKS) / POINTS;
/**
 * The side of the counts, in pixels; the picture is drawn from them at its
 * own size. The original counts at the size of the screen. Here every frame
 * sorts `POINTS` points per pixel, in about 20 passes that each make a grid
 * of them: raise it for a sharper picture, at that cost.
 */
const MAX_RESOLUTION = 256;
/** Not a point: sorts after all the others. */
const NONE = 1e9;

/** The cell holding entry `i` of a grid `width` cells wide, row by row. */
const cellOf = (i: number, width: number) => {
  "use gpu";
  return vec2(mod(i, width), floor(i / width));
};

/** Four random numbers from three ("Hash without Sine", by Dave Hoskins). */
const hash = (p: Vec3) => {
  "use gpu";
  let q = fract(vec4(p.x, p.y, p.z, p.x) * vec4(0.1031, 0.103, 0.0973, 0.1099));
  q += dot(q, vec4(q.w, q.z, q.x, q.y) + 33.33);
  return fract(
    (vec4(q.x, q.x, q.y, q.z) + vec4(q.y, q.z, q.z, q.w)) *
      vec4(q.z, q.y, q.w, q.x),
  );
};

/** One step of the orbit. */
const square = (z: Vec2, c: Vec2) => {
  "use gpu";
  return vec2(z.x * z.x - z.y * z.y, 2 * z.x * z.y) + c;
};

/**
 * Where a sample starts: c, and the first z (`.xy` and `.zw`). As in the
 * original, both fall at random in the same pixel: the sample in row `y` is
 * number `floor(y / resolution)` of the pixel in row `y % resolution`.
 */
const start = (cell: Vec2, resolution: number, seed: number) => {
  "use gpu";
  const pixel = vec2(cell.x, mod(cell.y, resolution));
  const r = hash(vec3(cell, seed));
  const c = (((pixel + r.xy) / resolution) * 2 - 1) * ZOOM;
  const z = (((pixel + r.zw) / resolution) * 2 - 1) * ZOOM;
  return vec4(c.x, c.y, z.x, z.y);
};

/**
 * How many points the orbit goes through before it escapes, or
 * `MAX_ITERATIONS` if it never does. An orbit that comes back to where it was
 * is caught in a cycle: it is stopped there, instead of running to the end.
 */
const escape = (c: Vec2, first: Vec2) => {
  "use gpu";
  let z = first;
  let saved = first;
  let check = 8;
  for (let n = 0; n < MAX_ITERATIONS; n++) {
    z = square(z, c);
    if (dot(z, z) > 4) {
      return n;
    }
    if (dot(z - saved, z - saved) < 1e-12) {
      return MAX_ITERATIONS;
    }
    if (n === check) {
      saved = z;
      check *= 2;
    }
  }
  return MAX_ITERATIONS;
};

/** The points of a sample's orbit that count: none if it never escapes. */
const counted = (n: number) => {
  "use gpu";
  return n < MAX_ITERATIONS ? n : 0;
};

// --- The passes ---------------------------------------------------------------

/** 1. The length of every sample's orbit. */
const orbits = (resolution: number, seed: number) =>
  compute([resolution, resolution * SAMPLES], (cell) => {
    "use gpu";
    const s = start(cell, resolution, seed);
    return escape(s.xy, s.zw);
  });

/**
 * 2. The points: each cell is one of the `PICKS` points of its group. They
 * split all the points of the group's orbits in even parts, with one random
 * offset, and each takes one point of its part. A point is its key, the pixel
 * times 3 plus how long its orbit is (0 for long, 1 for medium, 2 for short),
 * and its weight. `angle` turns the plane the orbits are seen in.
 */
const pick = (
  lengths: Grid<number>,
  resolution: number,
  seed: number,
  angle: number,
) =>
  compute([resolution, resolution * POINTS], (cell) => {
    "use gpu";
    const i = cell.x + cell.y * resolution;
    const group = floor(i / PICKS);
    // The samples of a group are spread over the whole picture: sample `j` of
    // group `g` is number `g + j * groups`.
    const groups = (resolution * resolution * POINTS) / PICKS;
    let total = 0;
    for (let j = 0; j < GROUP; j++) {
      total += counted(lengths.at(cellOf(group + j * groups, resolution)));
    }
    if (total < 1) {
      return vec2(NONE, 0);
    }
    const offset = hash(vec3(group, 0.5, seed)).x;
    // Which point of all of them, then which sample's orbit it is on.
    let wanted = floor(((i - group * PICKS + offset) / PICKS) * total);
    let sample = 0;
    let n = 0;
    for (let j = 0; j < GROUP; j++) {
      const steps = counted(lengths.at(cellOf(group + j * groups, resolution)));
      if (wanted < steps) {
        sample = group + j * groups;
        n = steps;
        break;
      }
      wanted -= steps;
    }
    const s = start(cellOf(sample, resolution), resolution, seed);
    const c = s.xy;
    let z = s.zw;
    for (let k = 0; k <= wanted; k++) {
      z = square(z, c);
    }
    // Seen in a plane between the one of z and the one of c.
    const p = ((cos(angle) * z + sin(angle) * c) / ZOOM) * 0.5 + 0.5;
    if (p.x < 0 || p.x >= 1 || p.y < 0 || p.y >= 1) {
      return vec2(NONE, 0);
    }
    const pixel = floor(p * resolution);
    const color = n < SHORT ? 2 : n < LONG ? 1 : 0;
    return vec2((pixel.x + pixel.y * resolution) * 3 + color, total / PICKS);
  });

/**
 * 3. One step of the sort: runs of `run` sorted points are merged two by two.
 * Each cell finds by a binary search how many of the points before it in the
 * merged run come from the first run: then it knows which point is its own.
 */
const merge = (points: Grid<Vec2>, run: number) =>
  compute([points.width, points.height], (cell) => {
    "use gpu";
    const width = points.size.x;
    const count = width * points.size.y;
    const i = cell.x + cell.y * width;
    const begin = floor(i / (2 * run)) * 2 * run;
    const r = i - begin;
    const left = clamp(count - begin, 0, run);
    const right = clamp(count - begin - run, 0, run);
    let lo = max(0, r - right);
    let hi = min(r, left);
    while (lo < hi) {
      const mid = floor((lo + hi) / 2);
      const a = points.at(cellOf(begin + mid, width)).x;
      const b = points.at(cellOf(begin + run + r - 1 - mid, width)).x;
      if (a <= b) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const a = points.at(cellOf(begin + lo, width));
    const b = points.at(cellOf(begin + run + r - lo, width));
    return lo < left && (r - lo >= right || a.x <= b.x) ? a : b;
  });

/** Where the first point with a key of at least `key` is, in the sorted points. */
const lowerBound = (points: Grid<Vec2>, key: number) => {
  "use gpu";
  const width = points.size.x;
  let lo = 0;
  let hi = width * points.size.y;
  while (lo < hi) {
    const mid = floor((lo + hi) / 2);
    if (points.at(cellOf(mid, width)).x < key) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
};

/** The weights of the points in pixel `index`, of long, medium and short orbits. */
const tally = (points: Grid<Vec2>, index: number) => {
  "use gpu";
  const width = points.size.x;
  let sum = vec3(0);
  const end = lowerBound(points, index * 3 + 3);
  for (let i = lowerBound(points, index * 3); i < end; i++) {
    const point = points.at(cellOf(i, width));
    const color = point.x - index * 3;
    sum += vec3(
      color < 0.5 ? point.y : 0,
      color > 0.5 && color < 1.5 ? point.y : 0,
      color > 1.5 ? point.y : 0,
    );
  }
  return sum;
};

const clear = (resolution: number) =>
  compute([resolution, resolution], () => {
    "use gpu";
    return vec4(0);
  });

/**
 * 4. The counts. Like the original, every point also counts in the pixel
 * across the horizontal axis: a pixel gathers its own points and those of
 * its mirror. The counts are scaled to what the original would hold.
 */
const accumulate = (
  points: Grid<Vec2>,
  counts: Grid<Vec4>,
  resolution: number,
) =>
  compute([resolution, resolution], (pixel) => {
    "use gpu";
    const own = pixel.x + pixel.y * resolution;
    const mirror = pixel.x + (resolution - 1 - pixel.y) * resolution;
    const hits = tally(points, own) + tally(points, mirror);
    return (
      counts.at(pixel) * DECAY + vec4(hits, 0) * ((1 - DECAY) / (1 - FADE))
    );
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
 * The picture, with the original's tone curve: short orbits count in all
 * three channels, medium ones in red and green, long ones in red only. The
 * counts are square: they fill the height of the picture, in its middle, and
 * the sides are black, as where nothing is counted.
 */
const show = (counts: Grid<Vec4>, width: number, height: number) =>
  compute([width, height], (pixel) => {
    "use gpu";
    const at = pixel - vec2((width - height) / 2, 0);
    if (at.x < 0 || at.x >= height) {
      return vec4(0, 0, 0, 1);
    }
    const h = sample(counts, ((at + 0.5) * counts.size.x) / height);
    const r = vec3(h.x + h.y + h.z, h.y + h.z, h.z) / EXPOSURE;
    const curve = pow(max(r, vec3(1e-9)), vec3(0.9, 0.8, 0.7));
    return vec4(smoothstep(0, 1, curve * 2.5), 1);
  });

// --- The CPU ------------------------------------------------------------------

// The counts stay on the GPU, from one frame to the next.
let counts: Grid<Vec4> | undefined;

export const render = ({ time, frame, width, height }: RenderContext) => {
  const resolution = Math.min(height, MAX_RESOLUTION);
  if (!counts || counts.width !== resolution) {
    counts = clear(resolution);
  }
  // Another set of samples every frame.
  const seed = ((frame * 0.6180339887) % 1) * 1000;
  let points = pick(orbits(resolution, seed), resolution, seed, SPEED * time);
  const count = points.width * points.height;
  for (let run = 1; run < count; run *= 2) {
    points = merge(points, run);
  }
  counts = accumulate(points, counts, resolution);
  return show(counts, width, height);
};
