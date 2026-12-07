import {
  abs,
  compute,
  length,
  max,
  mix,
  saturate,
  useCompute,
  vec2,
  vec4,
  type RenderContext,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

type Shape = (p: Vec2) => number;
type Shade = (uv: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
}

// Two kinds of shape, two kinds of shade: calling one is a switch on its kind.
const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

const box = ({ c, half }: { c: Vec2; half: Vec2 }): Shape => (p) => {
  "use gpu";
  const q = abs(p - c) - half;
  return max(q.x, q.y);
};

const gradient = ({ start, end }: { start: Vec4; end: Vec4 }): Shade => (uv) => {
  "use gpu";
  return mix(start, end, uv.x);
};

const solid = ({ color }: { color: Vec4 }): Shade => () => {
  "use gpu";
  return color;
};

// A tile is 16 by 16 pixels. The scene is in units of a 1080p picture:
// `scale` turns them into pixels.
const TILE = 16;

const touches = (shape: Shape, tile: Vec2, scale: number) => {
  "use gpu";
  return shape(((tile + 0.5) * TILE) / scale) * scale < TILE * 0.7072 + 0.5;
};

const Background = () => {
  "use gpu";
  return vec4(0);
};

const Drawings = ({ drawings, scale }: { drawings: Drawing[]; scale: number }) => {
  "use gpu";
  const { globalInvocationId, gridSize } = useCompute();
  const p = globalInvocationId + 0.5;
  let dst = vec4(0);
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(p / gridSize), saturate(0.5 - shape(p / scale) * scale));
  }
  return dst;
};

// A tile nothing touches does not hand its pixels an empty loop: it hands
// them another component.
const Tile = ({ tile, drawings, scale }: { tile: Vec2; drawings: Drawing[]; scale: number }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile, scale));
  if (tiled.length === 0) {
    return <Background />;
  }
  return <Drawings drawings={tiled} scale={scale} />;
};

export const render = ({ time, width, height, scale }: RenderContext) => {
  const drawings: Drawing[] = [
    {
      shape: circle({ c: vec2(960, 540), r: 200 + 50 * Math.sin(time) }),
      shade: gradient({ start: vec4(0, 1, 1, 1), end: vec4(1, 0, 1, 1) }),
    },
    {
      shape: box({ c: vec2(560 + 100 * Math.cos(time), 840), half: vec2(170, 68) }),
      shade: solid({ color: vec4(1, 0.35, 0.2, 1) }),
    },
    {
      shape: box({ c: vec2(1400, 250), half: vec2(118, 118) }),
      shade: gradient({ start: vec4(1, 0.8, 0.2, 1), end: vec4(0.2, 0.8, 0.4, 1) }),
    },
  ];
  const tiles = compute([Math.ceil(width / TILE), Math.ceil(height / TILE)], (tile) => (
    <Tile tile={tile} drawings={drawings} scale={scale} />
  ));
  const image = compute([width, height], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return {
    "What the pixels render": image,
    "The component each tile picked": tiles,
  };
};
