import {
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

// A tile is 16 by 16 pixels. The scene is in units of a 1080p picture:
// `scale` turns them into pixels.
const TILE = 16;

// Can this shape reach this tile? Its distance at the center says so.
const touches = (shape: Shape, tile: Vec2, scale: number) => {
  "use gpu";
  return shape(((tile + 0.5) * TILE) / scale) * scale < TILE * 0.7072 + 0.5;
};

const Drawings = ({ drawings, scale }: { drawings: Drawing[]; scale: number }) => {
  "use gpu";
  const { globalInvocationId, gridSize } = useCompute();
  const p = globalInvocationId + 0.5;
  let dst = vec4(1, 1, 1, 1);
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(p / gridSize), saturate(0.5 - shape(p / scale) * scale));
  }
  return dst;
};

// Runs once per tile. It returns an element, not a color: the rest of the
// program for this tile, with the drawings it kept.
const Tile = ({ tile, drawings, scale }: { tile: Vec2; drawings: Drawing[]; scale: number }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile, scale));
  return <Drawings drawings={tiled} scale={scale} />;
};

const CYAN = vec4(0, 1, 1, 1);
const MAGENTA = vec4(1, 0, 1, 1);

export const render = ({ time, width, height, scale }: RenderContext) => {
  // Orbits around the middle, wider than they are high.
  const drawings: Drawing[] = Array.from({ length: 24 }, (_, i) => {
    const angle = time * (0.3 + (i % 5) * 0.1) + i;
    const orbit = 120 + ((i * 37) % 80) * 4.5;
    return {
      shape: circle({
        c: vec2(960 + 1.6 * orbit * Math.cos(angle), 540 + orbit * Math.sin(angle)),
        r: 25 + (i % 4) * 12,
      }),
      shade: gradient(i % 2 ? { start: CYAN, end: MAGENTA } : { start: MAGENTA, end: CYAN }),
    };
  });
  // Pass one, per tile: which drawings can touch it?
  const tiles = compute([Math.ceil(width / TILE), Math.ceil(height / TILE)], (tile) => (
    <Tile tile={tile} drawings={drawings} scale={scale} />
  ));
  // Pass two, per pixel: render what its tile kept.
  const image = compute([width, height], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  // Two pictures, each under its key.
  return { "What the pixels render": image, "What each tile kept": tiles };
};
