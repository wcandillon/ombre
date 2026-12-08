import {
  compute,
  cos,
  distance,
  floor,
  f32,
  mix,
  smoothstep,
  u32,
  vec2,
  vec3,
  vec4,
  type Grid,
  type RenderContext,
  type Vec3,
} from "@wcandillon/retine";

// Jump flooding: for every cell, the nearest of a set of points, in a few
// passes instead of one loop over all the points per cell. The grid is 16:9.
const WIDTH = 480;
const HEIGHT = 270;
/** The first jump: a power of two, at least half the width. */
const REACH = 256;

// A point is its position, in `xy`, and its number, in `z`: its color comes
// from its number, so that it keeps it as it moves from cell to cell.
// A cell holds the nearest point it has heard of, or this.
const NONE = -1;

// Pass one: a cell knows a point only if the point is in it.
const plant = (points: Vec3[]) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    let found = vec3(NONE, NONE, NONE);
    for (const point of points) {
      const inside = floor(point.x) === cell.x && floor(point.y) === cell.y;
      found = inside ? point : found;
    }
    return found;
  });

// One jump: ask the eight cells `reach` away what they know, keep the nearest.
const jump = (grid: Grid<Vec3>, reach: number) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    let best = grid.at(cell);
    let nearest = best.x < 0 ? 1e9 : distance(best.xy, cell + 0.5);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const heard = grid.at(cell + vec2(dx, dy) * reach);
        const far = heard.x < 0 ? 1e9 : distance(heard.xy, cell + 0.5);
        if (far < nearest) {
          nearest = far;
          best = heard;
        }
      }
    }
    return best;
  });

/**
 * PCG's hash: integers give the same bits on every GPU, where a hash of
 * `sin` depends on how precisely each one computes it.
 */
const hash = (x: u32): u32 => {
  "use gpu";
  const state = x * 747796405 + 2891336453;
  const word = ((state >> ((state >> 28) + 4)) ^ state) * 277803737;
  return (word >> 22) ^ word;
};

// The picture: one color per point, darker away from it. It is `width` by
// `height` pixels, 16:9 as the grid: each pixel asks its cell for the nearest
// point, and measures the distance from where it is.
const show = (grid: Grid<Vec3>, width: number, height: number) =>
  compute([width, height], (pixel) => {
    "use gpu";
    const at = ((pixel + 0.5) * HEIGHT) / height;
    const point = grid.at(floor(at));
    const far = distance(point.xy, at);
    const hue = f32(hash(u32(point.z)) >> 8) / 16777216;
    const color = cos((vec3(0, 0.33, 0.67) + hue) * 6.2832) * 0.5 + 0.5;
    const shaded = mix(color, color * 0.35, smoothstep(0, 60, far));
    return vec4(mix(vec3(1), shaded, smoothstep(1.5, 3, far)), 1);
  });

export const render = ({ time, width, height }: RenderContext) => {
  // Orbits around the middle of the grid, wider than they are high.
  const points = Array.from({ length: 24 }, (_, i) => {
    const angle = time * (0.2 + (i % 5) * 0.07) + i * 2.4;
    const orbit = 20 + ((i * 53) % 100);
    return vec3(
      WIDTH / 2 + (16 / 9) * orbit * Math.cos(angle),
      HEIGHT / 2 + orbit * Math.sin(angle),
      i,
    );
  });
  let grid = plant(points);
  // Nine jumps, each half as far as the one before: 256, 128, ... 1.
  // The same kernel every time, with another `reach`.
  for (let reach = REACH; reach >= 1; reach /= 2) {
    grid = jump(grid, reach);
  }
  return show(grid, width, height);
};
