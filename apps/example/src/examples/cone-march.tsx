import {
  abs,
  clamp,
  compute,
  dot,
  exp,
  length,
  max,
  min,
  mix,
  normalize,
  saturate,
  useCompute,
  vec3,
  vec4,
  type Vec2,
  type Vec3,
} from "retine";

// A solid is a function of a point in space that returns a distance.
type Solid = (p: Vec3) => number;

interface Thing {
  solid: Solid;
  color: Vec3;
}

// Three kinds of solid. Each one closes over its own props, on the CPU.
const sphere = ({ c, r }: { c: Vec3; r: number }): Solid => (p) => {
  "use gpu";
  return length(p - c) - r;
};

const box = ({ c, half }: { c: Vec3; half: Vec3 }): Solid => (p) => {
  "use gpu";
  const q = abs(p - c) - half;
  return length(max(q, 0)) + min(max(q.x, max(q.y, q.z)), 0) - 0.05;
};

const floor = ({ y }: { y: number }): Solid => (p) => {
  "use gpu";
  return p.y - y;
};

// The scene is the nearest of its things.
const nearest = (things: Thing[], p: Vec3) => {
  "use gpu";
  let d = 100;
  for (const { solid } of things) {
    d = min(d, solid(p));
  }
  return d;
};

const colorAt = (things: Thing[], p: Vec3) => {
  "use gpu";
  let best = 100;
  let found = vec3(1);
  for (const { solid, color } of things) {
    const d = solid(p);
    if (d < best) {
      best = d;
      found = color;
    }
  }
  return found;
};

const normalAt = (things: Thing[], p: Vec3) => {
  "use gpu";
  const e = 0.002;
  return normalize(
    vec3(
      nearest(things, p + vec3(e, 0, 0)) - nearest(things, p - vec3(e, 0, 0)),
      nearest(things, p + vec3(0, e, 0)) - nearest(things, p - vec3(0, e, 0)),
      nearest(things, p + vec3(0, 0, e)) - nearest(things, p - vec3(0, 0, e)),
    ),
  );
};

// A tile is 8 by 8 pixels: the first pass runs once for 64 of them.
const TILE = 8;
const FAR = 40;

// `size` is the side of the picture, in pixels.
const rayThrough = (pixel: Vec2, size: number) => {
  "use gpu";
  const uv = (pixel * 2 - size) / size;
  return normalize(vec3(uv.x, -uv.y, -1.5));
};

const skyAt = (pixel: Vec2, size: number) => {
  "use gpu";
  const v = (pixel.y * 2 - size) / size;
  return mix(vec3(0.75, 0.85, 1), vec3(0.25, 0.45, 0.85), saturate(0.5 - v * 0.5));
};

// What a pixel renders when its tile found nothing: no march at all.
const Sky = () => {
  "use gpu";
  const { p, screen } = useCompute();
  return vec4(skyAt(p, screen.x), 1);
};

// What a pixel renders otherwise: a march that starts where its tile stopped.
const March = ({ things, eye, start }: { things: Thing[]; eye: Vec3; start: number }) => {
  "use gpu";
  const { p, screen } = useCompute();
  const dir = rayThrough(p, screen.x);
  const sky = skyAt(p, screen.x);

  let t = start;
  let hit = 0;
  for (let i = 0; i < 96; i++) {
    const d = nearest(things, eye + dir * t);
    if (d < 0.001) {
      hit = 1;
      break;
    }
    t += d;
    if (t > FAR) {
      break;
    }
  }
  if (hit < 0.5) {
    return vec4(sky, 1);
  }

  const at = eye + dir * t;
  const n = normalAt(things, at);
  const light = normalize(vec3(0.6, 0.8, 0.5));
  let shade = 1;
  let s = 0.05;
  for (let i = 0; i < 40; i++) {
    const d = nearest(things, at + n * 0.01 + light * s);
    shade = min(shade, (12 * d) / s);
    s += clamp(d, 0.02, 0.5);
    if (shade < 0.01 || s > 12) {
      break;
    }
  }
  const lit = colorAt(things, at) * (0.25 + 0.75 * saturate(dot(n, light)) * saturate(shade));
  return vec4(mix(lit, sky, 1 - exp(-0.0015 * t * t)), 1);
};

// Runs once per tile. It marches one cone that contains every ray of the
// tile, and stops where one of them could hit something. Then it hands its
// pixels the rest of the program: where to start from, or just the sky.
const Tile = ({ tile, things, eye }: { tile: Vec2; things: Thing[]; eye: Vec3 }) => {
  "use gpu";
  // The pass runs once per tile: the picture is TILE times wider.
  const size = useCompute().screen.x * TILE;
  const dir = rayThrough((tile + 0.5) * TILE, size);
  // How fast the rays of one tile spread: at a distance t, none is further
  // than t * spread from the ray through the center of the tile.
  const spread = ((TILE / size) * 1.4143) / 1.5;
  let t = 0;
  for (let i = 0; i < 64; i++) {
    const d = nearest(things, eye + dir * t);
    const radius = t * spread;
    if (d < radius) {
      break;
    }
    t += d - radius;
    if (t > FAR) {
      return <Sky />;
    }
  }
  return <March things={things} eye={eye} start={t} />;
};

// `size` is the side of the picture, in pixels: rounded up to whole tiles.
export const render = (time: number, _mouse?: unknown, size = 256) => {
  const tiles = Math.ceil(size / TILE);
  const things: Thing[] = [
    { solid: floor({ y: 0 }), color: vec3(0.85, 0.85, 0.8) },
    {
      solid: sphere({ c: vec3(-1.2, 1 + 0.4 * Math.sin(time * 2), 0), r: 0.8 }),
      color: vec3(0.95, 0.3, 0.35),
    },
    {
      solid: box({ c: vec3(1.2, 0.7, 0.3), half: vec3(0.6, 0.6, 0.6) }),
      color: vec3(0.25, 0.6, 0.95),
    },
    {
      solid: sphere({ c: vec3(0.2 + Math.cos(time), 0.35, 1.6 + Math.sin(time)), r: 0.35 }),
      color: vec3(1, 0.8, 0.2),
    },
  ];
  const eye = vec3(0, 1.6, 5);
  // Pass one, per tile of 8 by 8 pixels.
  const cones = compute([tiles, tiles], (tile) => <Tile tile={tile} things={things} eye={eye} />);
  // Pass two, per pixel: render what its tile handed over.
  const image = compute([tiles * TILE, tiles * TILE], (p) => {
    "use gpu";
    return cones.at(p / TILE);
  });
  return {
    "What the pixels render": image,
    "Each tile: a march from where its cone stopped, or the sky": cones,
  };
};
