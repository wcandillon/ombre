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
} from "@wcandillon/retine";

// A contour is a function of a position that returns a distance.
// A fill is a function of a position that returns a color.
type Contour = (p: Vec2) => number;
type Fill = (uv: Vec2) => Vec4;

interface Drawing {
  shape: Contour;
  shade: Fill;
}

// Closures: the props are bound on the CPU, the position on the GPU.
const circle = ({ c, r }: { c: Vec2; r: number }): Contour => (p) => {
  "use gpu";
  return length(p - c) - r;
};

const gradient = ({ start, end }: { start: Vec4; end: Vec4 }): Fill => (uv) => {
  "use gpu";
  return mix(start, end, uv.x);
};

// A component: it runs once per pixel, in the pass that renders it.
const Drawings = ({ drawings }: { drawings: Drawing[] }) => {
  "use gpu";
  const { globalInvocationId, gridSize } = useCompute();
  const p = globalInvocationId + 0.5;
  let dst = vec4(1, 1, 1, 1);
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(p / gridSize), saturate(0.5 - shape(p)));
  }
  return dst;
};

// Called every frame, on the CPU. The scene is data: nothing is recompiled.
// `size` is the side of the picture, in pixels: the scene is drawn for 256.
export const render = (time: number, _mouse?: unknown, size = 256) => {
  const k = size / 256;
  const drawings: Drawing[] = [
    {
      shape: circle({ c: vec2((128 + 48 * Math.cos(time)) * k, 128 * k), r: 64 * k }),
      shade: gradient({ start: vec4(0, 1, 1, 1), end: vec4(1, 0, 1, 1) }),
    },
  ];
  return compute([size, size], () => <Drawings drawings={drawings} />);
};
