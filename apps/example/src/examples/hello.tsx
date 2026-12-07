import {
  color,
  compute,
  length,
  mix,
  saturate,
  useCompute,
  vec2,
  vec4,
  type RenderContext,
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

// A component: it runs once per pixel, in the pass that renders it. The
// scene is in units of a 1080p picture: `scale` turns them into pixels.
const Drawings = ({ drawings, scale }: { drawings: Drawing[]; scale: number }) => {
  "use gpu";
  const { p, screen } = useCompute();
  // The pixel, in units of the scene.
  const q = p / scale;
  let dst = vec4(1, 1, 1, 1);
  for (const { shape, shade } of drawings) {
    // The distance is in units: in pixels, the edge is one pixel wide.
    dst = mix(dst, shade(p / screen), saturate(0.5 - shape(q) * scale));
  }
  return dst;
};

// Called every frame, on the CPU. The scene is data: nothing is recompiled.
export const render = ({ time, width, height, scale }: RenderContext) => {
  const drawings: Drawing[] = [
    {
      shape: circle({ c: vec2(960 + 200 * Math.cos(time), 540), r: 270 }),
      shade: gradient({ start: color("cyan"), end: color("magenta") }),
    },
  ];
  return compute([width, height], () => <Drawings drawings={drawings} scale={scale} />);
};
