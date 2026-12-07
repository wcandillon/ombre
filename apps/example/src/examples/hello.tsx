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
  type RenderContext,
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

// A component: it runs once per pixel, in the pass that renders it. The
// scene is in units of a 1080p picture: `scale` turns them into pixels.
const Drawings = ({ drawings, paper, scale }: { drawings: Drawing[]; paper: Vec4; scale: number }) => {
  "use gpu";
  const { globalInvocationId } = useCompute();
  const p = globalInvocationId + 0.5;
  // The pixel, in units of the scene.
  const q = p / scale;
  let dst = paper;
  for (const { shape, shade } of drawings) {
    // The distance is in units: in pixels, the edge is one pixel wide.
    dst = mix(dst, shade(q), saturate(0.5 - shape(q) * scale));
  }
  return dst;
};

// Called every frame, on the CPU. The scene is data: nothing is recompiled.
export const render = ({ time, width, height, scale }: RenderContext) => {
  const c = vec2(width / scale / 2, 540);
  const drawings: Drawing[] = [
    {
      shape: flower({ c, r: 400, petals: 8, turn: 0.2 * time }),
      shade: radial({ c, r: 400, inner: color("#ff3399"), outer: color("#ff9ad5") }),
    },
    {
      shape: circle({ c, r: 90 }),
      shade: solid({ color: color("#ffc200") }),
    },
  ];
  const paper = color("#efeee8");
  return compute([width, height], () => <Drawings drawings={drawings} paper={paper} scale={scale} />);
};
