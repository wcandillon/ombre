import {
  compute,
  length,
  mix,
  saturate,
  useCompute,
  vec2,
  vec4,
  type Vec2,
  type Vec4,
} from "retine";

// A shape is a function of a position that returns a distance.
// A shade is a function of a position that returns a color.
type Shape = (p: Vec2) => number;
type Shade = (uv: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
}

// Closures: the props are bound on the CPU, the position on the GPU.
const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

const gradient = ({ start, end }: { start: Vec4; end: Vec4 }): Shade => (uv) => {
  "use gpu";
  return mix(start, end, uv.x);
};

// A component: it runs once per pixel, in the pass that renders it.
const Drawings = ({ drawings }: { drawings: Drawing[] }) => {
  "use gpu";
  const { p, screen } = useCompute();
  let dst = vec4(1, 1, 1, 1);
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(p / screen), saturate(0.5 - shape(p)));
  }
  return dst;
};

// Called every frame, on the CPU. The scene is data: nothing is recompiled.
export const render = (time: number) => {
  const drawings: Drawing[] = [
    {
      shape: circle({ c: vec2(128 + 48 * Math.cos(time), 128), r: 64 }),
      shade: gradient({ start: vec4(0, 1, 1, 1), end: vec4(1, 0, 1, 1) }),
    },
  ];
  return compute([256, 256], () => <Drawings drawings={drawings} />);
};
