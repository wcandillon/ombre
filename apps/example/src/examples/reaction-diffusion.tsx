import {
  compute,
  dot,
  floor,
  fract,
  length,
  mix,
  normalize,
  saturate,
  sin,
  smoothstep,
  step,
  vec2,
  vec3,
  vec4,
  type Grid,
  type Vec2,
} from "retine";

// Gray-Scott reaction-diffusion: two chemicals, A and B, that diffuse and
// react. A cell holds their concentrations as (a, b).
const N = 128;
const FEED = 0.055;
const KILL = 0.062;

const random = (cell: Vec2) => {
  "use gpu";
  return fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
};

// A everywhere, and B in a few spots.
const seed = () =>
  compute([N, N], (cell) => {
    "use gpu";
    const blob = step(length(cell - N / 2), 6);
    // A few squares of 4 by 4 cells: a single cell of B would die out.
    const specks = step(0.985, random(floor(cell / 4)));
    return vec2(1, saturate(blob + specks));
  });

// One step of the simulation, from the state of the step before.
const react = (state: Grid<Vec2>) =>
  compute([N, N], (cell) => {
    "use gpu";
    const here = state.at(cell);
    // How much more of each chemical the neighbors hold.
    let spread = here * -1;
    spread +=
      (state.at(cell + vec2(1, 0)) +
        state.at(cell - vec2(1, 0)) +
        state.at(cell + vec2(0, 1)) +
        state.at(cell - vec2(0, 1))) *
      0.2;
    spread +=
      (state.at(cell + vec2(1, 1)) +
        state.at(cell - vec2(1, 1)) +
        state.at(cell + vec2(1, -1)) +
        state.at(cell + vec2(-1, 1))) *
      0.05;
    const a = here.x;
    const b = here.y;
    const reaction = a * b * b;
    return vec2(
      a + spread.x - reaction + FEED * (1 - a),
      b + 0.5 * spread.y + reaction - (KILL + FEED) * b,
    );
  });

// The picture: B as a height field, lit from the side.
// `size` is the side of the picture, in pixels.
const show = (state: Grid<Vec2>, size: number) =>
  compute([size, size], (p) => {
    "use gpu";
    const cell = (p * N) / size;
    const b = state.at(cell).y;
    const slope = vec2(
      state.at(cell + vec2(1, 0)).y - state.at(cell - vec2(1, 0)).y,
      state.at(cell + vec2(0, 1)).y - state.at(cell - vec2(0, 1)).y,
    );
    const n = normalize(vec3(slope * -4, 1));
    const light = saturate(dot(n, normalize(vec3(-0.5, -0.6, 0.7))));
    const ink = mix(vec3(0.96, 0.94, 0.88), vec3(0.1, 0.25, 0.45), smoothstep(0.1, 0.35, b));
    return vec4(ink * (0.55 + 0.6 * light), 1);
  });

let state: Grid<Vec2> | undefined;

export const render = (_time?: number, _mouse?: unknown, size = 256) => {
  state ??= seed();
  // Twelve steps of the simulation per frame: twelve passes, one kernel.
  for (let i = 0; i < 12; i++) {
    state = react(state);
  }
  return show(state, size);
};
