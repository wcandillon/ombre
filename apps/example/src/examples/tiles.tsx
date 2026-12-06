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

type Shape = (p: Vec2) => number;
type Shade = (uv: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
}

const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

const gradient = ({ start, end }: { start: Vec4; end: Vec4 }): Shade => (uv) => {
  "use gpu";
  return mix(start, end, uv.x);
};

const TILE = 16;

// Can this shape reach this tile? Its distance at the center says so.
const touches = (shape: Shape, tile: Vec2) => {
  "use gpu";
  return shape((tile + 0.5) * TILE) < TILE * 0.7072 + 0.5;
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

// Runs once per tile. It returns an element, not a color: the rest of the
// program for this tile, with the drawings it kept.
const Tile = ({ tile, drawings }: { tile: Vec2; drawings: Drawing[] }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile));
  return <Drawings drawings={tiled} />;
};

const CYAN = vec4(0, 1, 1, 1);
const MAGENTA = vec4(1, 0, 1, 1);

export const render = (time: number) => {
  const drawings: Drawing[] = Array.from({ length: 24 }, (_, i) => {
    const angle = time * (0.3 + (i % 5) * 0.1) + i;
    const orbit = 30 + ((i * 37) % 80);
    return {
      shape: circle({
        c: vec2(128 + orbit * Math.cos(angle), 128 + orbit * Math.sin(angle)),
        r: 6 + (i % 4) * 3,
      }),
      shade: gradient(i % 2 ? { start: CYAN, end: MAGENTA } : { start: MAGENTA, end: CYAN }),
    };
  });
  // Pass one, per tile: which drawings can touch it?
  const tiles = compute([16, 16], (tile) => <Tile tile={tile} drawings={drawings} />);
  // Pass two, per pixel: render what its tile kept.
  const image = compute([256, 256], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return { image, tiles };
};
