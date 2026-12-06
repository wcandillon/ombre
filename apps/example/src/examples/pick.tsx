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
  type Vec2,
  type Vec4,
} from "retine";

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

const TILE = 16;

const touches = (shape: Shape, tile: Vec2) => {
  "use gpu";
  return shape((tile + 0.5) * TILE) < TILE * 0.7072 + 0.5;
};

const Background = () => {
  "use gpu";
  return vec4(0.97, 0.97, 0.95, 1);
};

const Drawings = ({ drawings }: { drawings: Drawing[] }) => {
  "use gpu";
  const { p, screen } = useCompute();
  let dst = vec4(1, 1, 1, 1);
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(p / screen), saturate(0.5 - shape(p)));
  }
  return dst;
};

// A tile nothing touches does not hand its pixels an empty loop: it hands
// them another component.
const Tile = ({ tile, drawings }: { tile: Vec2; drawings: Drawing[] }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile));
  if (tiled.length === 0) {
    return <Background />;
  }
  return <Drawings drawings={tiled} />;
};

// `size` is the side of the picture, in pixels: the scene is drawn for 256.
export const render = (time: number, _mouse?: unknown, size = 256) => {
  const k = size / 256;
  const drawings: Drawing[] = [
    {
      shape: circle({ c: vec2(128 * k, 128 * k), r: (48 + 12 * Math.sin(time)) * k }),
      shade: gradient({ start: vec4(0, 1, 1, 1), end: vec4(1, 0, 1, 1) }),
    },
    {
      shape: box({ c: vec2((64 + 24 * Math.cos(time)) * k, 200 * k), half: vec2(40 * k, 16 * k) }),
      shade: solid({ color: vec4(1, 0.35, 0.2, 1) }),
    },
    {
      shape: box({ c: vec2(196 * k, 60 * k), half: vec2(28 * k, 28 * k) }),
      shade: gradient({ start: vec4(1, 0.8, 0.2, 1), end: vec4(0.2, 0.8, 0.4, 1) }),
    },
  ];
  const tiles = compute([Math.ceil(size / TILE), Math.ceil(size / TILE)], (tile) => (
    <Tile tile={tile} drawings={drawings} />
  ));
  const image = compute([size, size], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return {
    "What the pixels render": image,
    "The component each tile picked": tiles,
  };
};
