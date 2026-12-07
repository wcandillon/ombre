// More of the language than the demo uses: two kinds of shape and of shade, a
// tile that picks which component its pixels render, and a kernel that captures
// plain values.

import { abs, compute, length, max, mix, saturate, useCompute, vec4, type Vec2, type Vec4 } from "@wcandillon/retine";

type Shape = (p: Vec2) => number;
type Shade = (uv: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
}

export const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

export const box = ({ c, half }: { c: Vec2; half: Vec2 }): Shape => (p) => {
  "use gpu";
  const q = abs(p - c) - half;
  return max(q.x, q.y);
};

export const gradient = ({ start, end }: { start: Vec4; end: Vec4 }): Shade => (uv) => {
  "use gpu";
  return mix(start, end, uv.x);
};

export const solid = ({ color }: { color: Vec4 }): Shade => () => {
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
  return vec4(1, 1, 1, 1);
};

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

// A tile nothing touches does not hand its pixels a loop: it hands them another component.
const Tile = ({ tile, drawings }: { tile: Vec2; drawings: Drawing[] }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile));
  if (tiled.length === 0) {
    return <Background />;
  }
  return <Drawings drawings={tiled} />;
};

export const onePass = (drawings: Drawing[]) => compute([256, 256], () => <Drawings drawings={drawings} />);

export const twoPass = (drawings: Drawing[]) => {
  const tiles = compute([16, 16], (tile) => <Tile tile={tile} drawings={drawings} />);
  const image = compute([256, 256], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return { tiles, image };
};

/** A kernel that returns a color directly, from plain values it captured. */
export const ramp = (tint: Vec4, scale: number) =>
  compute([4, 2], (cell) => {
    "use gpu";
    return tint * scale + vec4(cell.x, cell.y, 0, 0);
  });
