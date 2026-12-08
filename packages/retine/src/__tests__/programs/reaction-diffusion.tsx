import {
  compute,
  dot,
  f32,
  floor,
  fract,
  length,
  max,
  mix,
  normalize,
  pow,
  saturate,
  smoothstep,
  step,
  u32,
  vec2,
  vec3,
  vec4,
  type Grid,
  type RenderContext,
  type Vec2,
} from "@wcandillon/retine";

// Gray-Scott reaction-diffusion: two chemicals, A and B, that diffuse and
// react. A cell holds their concentrations as (a, b). The grid is 16:9.
const WIDTH = 384;
const HEIGHT = 216;

// The feed and kill rates change across the grid, so that each region grows
// its own pattern: spots on the left, then worms, then mazes at the bottom
// right.
const rates = (cell: Vec2) => {
  "use gpu";
  const uv = cell / vec2(WIDTH, HEIGHT);
  return vec2(mix(0.03, 0.046, uv.x), mix(0.064, 0.0595, uv.y));
};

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

/** A number in [0, 1) for a cell: its 24 high bits, which an f32 holds exactly. */
const random = (cell: Vec2) => {
  "use gpu";
  return f32(hash(u32(cell.x) + hash(u32(cell.y))) >> 8) / 16777216;
};

// A everywhere, and B in a few spots.
const seed = () =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const blob = step(length(cell - vec2(WIDTH, HEIGHT) / 2), 8);
    // A few squares of 4 by 4 cells: a single cell of B would die out.
    const specks = step(0.98, random(floor(cell / 4)));
    return vec2(1, saturate(blob + specks));
  });

// One step of the simulation, from the state of the step before.
const react = (state: Grid<Vec2>) =>
  compute([WIDTH, HEIGHT], (cell) => {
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
    const { x: feed, y: kill } = rates(cell);
    const reaction = a * b * b;
    return vec2(
      a + spread.x - reaction + feed * (1 - a),
      b + 0.5 * spread.y + reaction - (kill + feed) * b,
    );
  });

// B between the centers of the four nearest cells: the picture is larger than
// the grid, and stays smooth.
const bAt = (state: Grid<Vec2>, at: Vec2) => {
  "use gpu";
  const q = at - 0.5;
  const i = floor(q);
  const f = fract(q);
  const top = mix(state.at(i).y, state.at(i + vec2(1, 0)).y, f.x);
  const bottom = mix(state.at(i + vec2(0, 1)).y, state.at(i + vec2(1, 1)).y, f.x);
  return mix(top, bottom, f.y);
};

// The picture: B as a glossy relief, lit from the top left. It is `width` by
// `height` pixels, 16:9 as the grid.
const show = (state: Grid<Vec2>, width: number, height: number) =>
  compute([width, height], (p) => {
    "use gpu";
    const at = ((p + 0.5) * HEIGHT) / height;
    const b = bAt(state, at);
    const slope = vec2(
      bAt(state, at + vec2(0.5, 0)) - bAt(state, at - vec2(0.5, 0)),
      bAt(state, at + vec2(0, 0.5)) - bAt(state, at - vec2(0, 0.5)),
    );
    const n = normalize(vec3(slope * -6, 1));
    const light = normalize(vec3(-0.5, -0.6, 0.7));
    const view = vec3(0, 0, 1);
    const half = normalize(light + view);

    // From the deep background, to teal, to a warm crest.
    const t = smoothstep(0.08, 0.38, b);
    let ink = mix(vec3(0.03, 0.04, 0.1), vec3(0.0, 0.45, 0.55), smoothstep(0, 0.6, t));
    ink = mix(ink, vec3(1, 0.78, 0.45), smoothstep(0.55, 1, t));

    const diffuse = 0.35 + 0.75 * saturate(dot(n, light));
    const gloss = pow(max(dot(n, half), 0), 48) * smoothstep(0.1, 0.4, t);
    const rim = pow(1 - n.z, 2) * 2.5;
    const col = ink * diffuse + vec3(gloss * 0.8) + vec3(0.3, 0.6, 0.8) * rim * t;
    // Darker at the corners.
    const r = length(p / vec2(width, height) - 0.5);
    return vec4(col * (1 - 0.5 * r * r), 1);
  });

let state: Grid<Vec2> | undefined;

export const render = ({ width, height }: RenderContext) => {
  state ??= seed();
  // Sixteen steps of the simulation per frame: sixteen passes, one kernel.
  for (let i = 0; i < 16; i++) {
    state = react(state);
  }
  return show(state, width, height);
};
