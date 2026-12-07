/** @jsxImportSource @wcandillon/retine */
import {
  atan2,
  color,
  compute,
  cos,
  length,
  max,
  mix,
  round,
  saturate,
  sin,
  useCompute,
  vec2,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

// A shape is a function of a position that returns a distance: negative inside.
// A shade is a function of a position that returns a color.
type Shape = (p: Vec2) => number;
type Shade = (p: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
}

// Closures: the props are bound on the CPU, the position on the GPU.

/** `petals` petals around `c`, `r` long, turned by `turn`. A petal is what two discs share. */
const flower = ({ c, r, petals, turn }: { c: Vec2; r: number; petals: number; turn: number }): Shape => (p) => {
  "use gpu";
  // The point, turned onto the nearest petal: y runs along it.
  const q = (p - c) / r;
  const slice = (2 * Math.PI) / petals;
  const a = atan2(q.x, -q.y) - turn;
  const b = a - slice * round(a / slice);
  const petal = length(q) * vec2(sin(b), cos(b));
  return r * max(length(petal - vec2(-0.32, 0.5)) - 0.6, length(petal - vec2(0.32, 0.5)) - 0.6);
};

const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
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

// A component: it runs once per pixel, in the pass that renders it.
const Drawings = ({ drawings, paper }: { drawings: Drawing[]; paper: Vec4 }) => {
  "use gpu";
  const { globalInvocationId } = useCompute();
  const p = globalInvocationId + 0.5;
  let dst = paper;
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(p), saturate(0.5 - shape(p)));
  }
  return dst;
};

// Called on the CPU. The scene is data.
export const render = () => {
  const c = vec2(128, 128);
  const drawings: Drawing[] = [
    {
      shape: flower({ c, r: 110, petals: 8, turn: 0 }),
      shade: radial({ c, r: 110, inner: color("#ff3399"), outer: color("#ff9ad5") }),
    },
    {
      shape: circle({ c, r: 25 }),
      shade: solid({ color: color("#ffc200") }),
    },
  ];
  const paper = color("#efeee8");
  return compute([256, 256], () => <Drawings drawings={drawings} paper={paper} />);
};
