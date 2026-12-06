import {
  compute,
  dot,
  fract,
  mix,
  mod,
  sin,
  step,
  vec2,
  vec3,
  vec4,
  type Grid,
  type Vec2,
} from "retine";

// Conway's Game of Life: each generation is computed from the one before.
const N = 128;

const random = (cell: Vec2) => {
  "use gpu";
  return fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
};

// The first generation: about a third of the cells are alive.
const seed = () =>
  compute([N, N], (cell) => {
    "use gpu";
    return step(0.65, random(cell));
  });

// The next generation. `cells` is the result of an earlier pass: it never
// left the GPU.
const next = (cells: Grid<number>) =>
  compute([N, N], (cell) => {
    "use gpu";
    let neighbors = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        // The world wraps around.
        neighbors += cells.at(mod(cell + vec2(dx, dy), N));
      }
    }
    const alive = cells.at(cell);
    neighbors -= alive;
    // Born with three neighbors, stays alive with two or three.
    const born = step(2.5, neighbors) * step(neighbors, 3.5);
    const stays = step(1.5, neighbors) * step(neighbors, 3.5);
    return mix(born, stays, alive);
  });

// `size` is the side of the picture, in pixels.
const show = (cells: Grid<number>, size: number) =>
  compute([size, size], (p) => {
    "use gpu";
    const alive = cells.at((p * N) / size);
    return vec4(mix(vec3(0.05, 0.07, 0.12), vec3(0.35, 0.95, 0.65), alive), 1);
  });

// The state lives on the GPU, from one frame to the next.
let cells: Grid<number> | undefined;
let frame = 0;

export const render = (_time?: number, _mouse?: unknown, size = 256) => {
  if (!cells) {
    cells = seed();
  } else if (frame % 4 === 0) {
    cells = next(cells);
  }
  frame++;
  return show(cells, size);
};
