import {
  compute,
  length,
  mix,
  saturate,
  useCompute,
  vec2,
  vec4,
  type List,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

// A shape is a function of a position that returns a distance; a shade returns a color.
type Shape = (p: Vec2) => number;
type Shade = (uv: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
}

// Closures: the props are bound on the CPU, the position on the GPU.
export const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

export const gradient = ({ start, end }: { start: Vec4; end: Vec4 }): Shade => (uv) => {
  "use gpu";
  return mix(start, end, uv.x);
};

const TILE = 16;

const touches = (shape: Shape, tile: Vec2) => {
  "use gpu";
  const center = (tile + 0.5) * TILE;
  return shape(center) < TILE * 0.7072 + 0.5;
};

// Components: a function of props that returns a color, or an element.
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

const Tile = ({ tile, drawings }: { tile: Vec2; drawings: Drawing[] }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile));
  return <Drawings drawings={tiled} />;
};

/** One pass: every pixel loops over every drawing. */
export const onePass = (drawings: Drawing[]) => compute([256, 256], () => <Drawings drawings={drawings} />);

/** Two passes: each tile keeps the drawings that can touch it, each pixel renders what its tile kept. */
export const twoPass = (drawings: Drawing[]) => {
  const tiles = compute([16, 16], (tile) => <Tile tile={tile} drawings={drawings} />);
  const image = compute([256, 256], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return { tiles, image };
};

/** The same tile, keeping up to 64 drawings: its List type sets the capacity. */
const WideTile = ({ tile, drawings }: { tile: Vec2; drawings: Drawing[] }) => {
  "use gpu";
  const tiled: List<Drawing, 64> = drawings.filter(({ shape }) => touches(shape, tile));
  return <Drawings drawings={tiled} />;
};

export const wideTwoPass = (drawings: Drawing[]) => {
  const tiles = compute([16, 16], (tile) => <WideTile tile={tile} drawings={drawings} />);
  const image = compute([256, 256], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return { tiles, image };
};

/** The same two passes, with the CPU reading the tiles in between: the tile pass can run again meanwhile, on another scene. */
export const slowTwoPass = async (drawings: Drawing[]) => {
  const tiles = compute([16, 16], (tile) => <Tile tile={tile} drawings={drawings} />);
  await tiles;
  return compute([256, 256], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
};

const CYAN = vec4(0, 1, 1, 1);
const MAGENTA = vec4(1, 0, 1, 1);

export const drawings: Drawing[] = [
  {
    shape: circle({ c: vec2(128, 128), r: 64 }),
    shade: gradient({ start: CYAN, end: MAGENTA }),
  },
];
