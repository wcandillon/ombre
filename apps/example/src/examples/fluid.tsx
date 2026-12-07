import {
  compute,
  dot,
  exp,
  floor,
  mix,
  vec2,
  vec3,
  vec4,
  type Grid,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

// A fluid, the way Jos Stam's "Stable Fluids" does it: every frame, the
// velocity carries itself along, is made free of sources and sinks by solving
// for a pressure, then carries the ink. Twenty-five passes per frame, on a
// grid of 16:9.
const WIDTH = 224;
const HEIGHT = 126;

// Something that pushes the fluid around a point, and drops ink there.
interface Jet {
  at: Vec2;
  push: Vec2;
  ink: Vec4;
}

// Reads a grid between its cells: the four around `at`, blended.
const sample = <T extends Vec2 | Vec4>(grid: Grid<T>, at: Vec2): T => {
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

const still = () =>
  compute([WIDTH, HEIGHT], () => {
    "use gpu";
    return vec2(0, 0);
  });

const flat = () =>
  compute([WIDTH, HEIGHT], () => {
    "use gpu";
    return 0;
  });

const clear = () =>
  compute([WIDTH, HEIGHT], () => {
    "use gpu";
    return vec4(0, 0, 0, 1);
  });

// The velocity carries itself along, and the jets push.
const advect = (velocity: Grid<Vec2>, jets: Jet[]) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const here = cell + 0.5;
    let moved = sample(velocity, here - velocity.at(cell)) * 0.999;
    for (const { at, push } of jets) {
      moved += push * exp(-dot(here - at, here - at) / 30);
    }
    return moved;
  });

// How much more flows out of a cell than into it.
const divergence = (velocity: Grid<Vec2>) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const right = velocity.at(cell + vec2(1, 0)).x;
    const left = velocity.at(cell - vec2(1, 0)).x;
    const up = velocity.at(cell + vec2(0, 1)).y;
    const down = velocity.at(cell - vec2(0, 1)).y;
    return 0.5 * (right - left + up - down);
  });

// One step towards the pressure that would cancel that.
const relax = (pressure: Grid<number>, outflow: Grid<number>) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const around =
      pressure.at(cell + vec2(1, 0)) +
      pressure.at(cell - vec2(1, 0)) +
      pressure.at(cell + vec2(0, 1)) +
      pressure.at(cell - vec2(0, 1));
    return (around - outflow.at(cell)) * 0.25;
  });

// The velocity, minus what the pressure pushes back.
const project = (velocity: Grid<Vec2>, pressure: Grid<number>) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const slope = vec2(
      pressure.at(cell + vec2(1, 0)) - pressure.at(cell - vec2(1, 0)),
      pressure.at(cell + vec2(0, 1)) - pressure.at(cell - vec2(0, 1)),
    );
    return velocity.at(cell) - slope * 0.5;
  });

// The ink is carried by the velocity, and the jets drop more.
const carry = (ink: Grid<Vec4>, velocity: Grid<Vec2>, jets: Jet[]) =>
  compute([WIDTH, HEIGHT], (cell) => {
    "use gpu";
    const here = cell + 0.5;
    let moved = sample(ink, here - velocity.at(cell)) * 0.992;
    for (const jet of jets) {
      moved += jet.ink * exp(-dot(here - jet.at, here - jet.at) / 10);
    }
    return moved;
  });

// The picture is `width` by `height` pixels, 16:9 as the grid.
const show = (ink: Grid<Vec4>, width: number, height: number) =>
  compute([width, height], (p) => {
    "use gpu";
    const color = sample(ink, ((p + 0.5) * HEIGHT) / height).xyz;
    return vec4(mix(vec3(0.03, 0.04, 0.08), vec3(1), 1 - exp(color * -1.6)), 1);
  });

// The state of the fluid: it stays on the GPU from one frame to the next.
let velocity: Grid<Vec2> | undefined;
let pressure: Grid<number> | undefined;
let ink: Grid<Vec4> | undefined;

const INKS = [vec4(0.9, 0.25, 0.2, 0), vec4(0.2, 0.55, 0.95, 0), vec4(0.95, 0.75, 0.2, 0)];

export const render = ({ time, width, height }: RenderContext) => {
  velocity ??= still();
  pressure ??= flat();
  ink ??= clear();

  // Three jets that circle the middle and push across it.
  const jets: Jet[] = INKS.map((color, i) => {
    const angle = time * 0.6 + (i * 2 * Math.PI) / 3;
    const [x, y] = [Math.cos(angle), Math.sin(angle)];
    return {
      at: vec2(WIDTH / 2 + 38 * x, HEIGHT / 2 + 38 * y),
      push: vec2(-0.5 * x - 0.35 * y, -0.5 * y + 0.35 * x),
      ink: vec4(color.x * 0.22, color.y * 0.22, color.z * 0.22, 0),
    };
  });

  velocity = advect(velocity, jets);
  const outflow = divergence(velocity);
  // Twenty steps of the same kernel, each from the result of the one before.
  for (let i = 0; i < 20; i++) {
    pressure = relax(pressure, outflow);
  }
  velocity = project(velocity, pressure);
  ink = carry(ink, velocity, jets);
  return show(ink, width, height);
};
