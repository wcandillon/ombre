import {
  compute,
  cos,
  distance,
  dot,
  floor,
  fract,
  mix,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
  type Grid,
  type Vec2,
} from "retine";

// Jump flooding: for every cell, the nearest of a set of points, in a few
// passes instead of one loop over all the points per cell.
const N = 256;

// A cell holds the position of the nearest point it has heard of, or this.
const NONE = -1;

// Pass one: a cell knows a point only if the point is in it.
const plant = (points: Vec2[]) =>
  compute([N, N], (cell) => {
    "use gpu";
    let found = vec2(NONE, NONE);
    for (const point of points) {
      const inside = floor(point.x) === cell.x && floor(point.y) === cell.y;
      found = inside ? point : found;
    }
    return found;
  });

// One jump: ask the eight cells `reach` away what they know, keep the nearest.
const jump = (grid: Grid<Vec2>, reach: number) =>
  compute([N, N], (cell) => {
    "use gpu";
    let best = grid.at(cell);
    let nearest = best.x < 0 ? 1e9 : distance(best, cell + 0.5);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const heard = grid.at(cell + vec2(dx, dy) * reach);
        const far = heard.x < 0 ? 1e9 : distance(heard, cell + 0.5);
        if (far < nearest) {
          nearest = far;
          best = heard;
        }
      }
    }
    return best;
  });

// The picture: one color per point, darker away from it. `size` is its side,
// in pixels: each pixel asks its cell for the nearest point, and measures the
// distance from where it is.
const show = (grid: Grid<Vec2>, size: number) =>
  compute([size, size], (pixel) => {
    "use gpu";
    const at = ((pixel + 0.5) * N) / size;
    const point = grid.at(floor(at));
    const far = distance(point, at);
    const hue = fract(sin(dot(floor(point), vec2(12.9898, 78.233))) * 43758.5453);
    const color = cos((vec3(0, 0.33, 0.67) + hue) * 6.2832) * 0.5 + 0.5;
    const shaded = mix(color, color * 0.35, smoothstep(0, 60, far));
    return vec4(mix(vec3(1), shaded, smoothstep(1.5, 3, far)), 1);
  });

export const render = (time: number, _mouse?: unknown, size = 256) => {
  const points = Array.from({ length: 24 }, (_, i) => {
    const angle = time * (0.2 + (i % 5) * 0.07) + i * 2.4;
    const orbit = 20 + ((i * 53) % 100);
    return vec2(128 + orbit * Math.cos(angle), 128 + orbit * Math.sin(angle));
  });
  let grid = plant(points);
  // Eight jumps, each half as far as the one before: 128, 64, ... 1.
  // The same kernel every time, with another `reach`.
  for (let reach = N / 2; reach >= 1; reach /= 2) {
    grid = jump(grid, reach);
  }
  return show(grid, size);
};
