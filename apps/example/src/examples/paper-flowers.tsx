// Paper flowers: the flowers of the other examples, cut out of paper and
// standing in a field, in 3D. The sun casts their shadows: on the field, and
// on each other. The flowers, the light and the camera are in ./paper.
//
// The picture is ray marched, in two passes. The first runs once per tile of
// 8 by 8 pixels: it keeps the flowers a cone around the tile's rays can
// reach, and marches the cone until one of them could be hit. It returns an
// element: the sky, the field, or a march that starts where the cone
// stopped. The second runs once per pixel, and renders it. See the tiles on
// the right.

import {
  color,
  compute,
  cross,
  dot,
  length,
  max,
  min,
  mix,
  normalize,
  useCompute,
  vec2,
  vec3,
  vec4,
  type Color,
  type List,
  type RenderContext,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

import {
  colorAt,
  FAR,
  flowersAt,
  FOCAL,
  HARD,
  HEAD,
  LIGHT,
  lit,
  lookAt,
  normalAt,
  rayThrough,
  TURNED,
  type Camera,
  type Flower,
} from "./paper";

// --- Parameters (edit me) -----------------------------------------------------

const SKY = color("#cfe3f3");
const FIELD = color("#efeee8");
/** The colors of a flower: its outer petals, its inner petals, its heart. */
const COLORS: [Color, Color, Color][] = [
  ["#ff68d9", "#ff3399", "#ffc200"],
  ["#fffaf2", "#ff9ad5", "#ffc200"],
  ["#ffc200", "#ff9300", "#f01f25"],
  ["#ff9300", "#ff6a00", "#ffc200"],
  ["#f01f25", "#b40709", "#ffc200"],
  ["#72bcfa", "#3893ff", "#fffaf2"],
];

// --- Two passes ---------------------------------------------------------------

const TILE = 8;

/**
 * Can a ray of the cone from `from` along `dir` reach this flower, stem
 * included? The cone is `base` wide where it starts, and widens by `spread`
 * for each unit along it.
 */
const reaches = (f: Flower, from: Vec3, dir: Vec3, base: number, spread: number) => {
  "use gpu";
  // The sphere around the whole flower, from the ground to its head: around
  // the middle of its stem, out to the corners of its head.
  const middle = vec3(f.c.x, 0.5 * f.c.y, f.c.z);
  const radius = 1.05 * length(vec2(0.5 * f.c.y + HEAD * f.size, HEAD * f.size));
  const o = middle - from;
  const along = dot(o, dir);
  return length(o - dir * along) < radius + base + max(along, 0) * spread * 1.05;
};

const Sky = () => {
  "use gpu";
  return SKY;
};

/** The field, where no flower is in the way: a plane, lit by the sun or not. `flowers` are the ones whose shadows can reach it. */
const Field = ({ flowers, camera }: { flowers: Flower[]; camera: Camera }) => {
  "use gpu";
  const { globalInvocationId } = useCompute();
  const p = globalInvocationId + 0.5;
  const dir = rayThrough(p + 0.5, camera);
  if (dir.y > -0.0001) {
    return SKY;
  }
  const at = camera.eye + dir * (-camera.eye.y / dir.y);
  return vec4(lit(flowers, at, vec3(0, 1, 0), FIELD.xyz, 0), 1);
};

/**
 * A march through the flowers its tile kept, from where the tile's cone
 * stopped, to the field. Where a ray passes within a pixel of the edge of a
 * flower, that edge is mixed in: the nearer, the more.
 */
const March = ({ near, flowers, camera, start }: { near: Flower[]; flowers: Flower[]; camera: Camera; start: number }) => {
  "use gpu";
  const { globalInvocationId } = useCompute();
  const p = globalInvocationId + 0.5;
  const dir = rayThrough(p + 0.5, camera);
  const eye = camera.eye;
  // How wide a pixel is, for each unit along the ray.
  const pixel = 2 / (camera.screen.y * FOCAL);
  // Where the ray meets the field, if it does.
  const field = dir.y < 0 ? -eye.y / dir.y : FAR;
  let t = start;
  let hit = false;
  let edge = 1;
  let edgeAt = 0;
  let last = 1e9;
  let lastWidth = 1;
  let lastAt = 0;
  for (let i = 0; i < 80; i++) {
    if (t > field) {
      break;
    }
    const d = flowersAt(near, eye + dir * t);
    const width = t * pixel;
    if (d < 0.05 * width) {
      hit = true;
      break;
    }
    // The ray came within a pixel of a flower, and moves away from it: an
    // edge it passed.
    if (d > last && last < lastWidth && last / lastWidth < edge) {
      edge = last / lastWidth;
      edgeAt = lastAt;
    }
    last = d;
    lastWidth = width;
    lastAt = t;
    t += d;
  }
  let rgb = SKY.xyz;
  if (hit) {
    const at = eye + dir * t;
    rgb = lit(flowers, at, normalAt(near, at), colorAt(near, at), TURNED);
  } else if (dir.y < 0) {
    rgb = lit(flowers, eye + dir * field, vec3(0, 1, 0), FIELD.xyz, 0);
  }
  if (edge < 1) {
    const at = eye + dir * edgeAt;
    const passed = lit(flowers, at, normalAt(near, at), colorAt(near, at), TURNED);
    rgb = mix(rgb, passed, 1 - edge);
  }
  return vec4(rgb, 1);
};

// Runs once per tile. It keeps the flowers its cone can reach, and marches
// the cone through them until one could be hit. It returns the rest of the
// program for the tile's pixels. Where they only see the field, it keeps the
// flowers whose shadows can fall on the patch of field they see: the cone
// from there towards the sun.
const Tile = ({ tile, flowers, camera }: { tile: Vec2; flowers: Flower[]; camera: Camera }) => {
  "use gpu";
  const dir = rayThrough((tile + 0.5) * TILE, camera);
  // How fast the cone widens: at a distance t, every ray of the tile is
  // within t * spread of the one through its center.
  const spread = (TILE * 1.4143) / (camera.screen.y * FOCAL);
  const near: List<Flower, 16> = flowers.filter((f) => reaches(f, camera.eye, dir, 0, spread));
  // The patch of field the tile sees: where its middle ray meets the field,
  // and how far its rays spread there, longer the lower they come in.
  const ground = min(-camera.eye.y / min(dir.y, -0.0001), FAR);
  const patch = camera.eye + dir * ground;
  const across = (ground * spread) / max(-dir.y, 0.05);
  // A shadow's edge is about the distance to what casts it, over HARD.
  const casters: List<Flower, 16> = flowers.filter((f) => reaches(f, vec3(patch.x, 0, patch.z), LIGHT, across, 1 / HARD));
  if (near.length === 0) {
    if (dir.y > spread) {
      return <Sky />;
    }
    return <Field flowers={casters} camera={camera} />;
  }
  let t = 0;
  for (let i = 0; i < 48; i++) {
    const at = camera.eye + dir * t;
    const radius = t * spread;
    // Every ray of the tile has met the field, before any flower.
    if (at.y < -radius) {
      return <Field flowers={casters} camera={camera} />;
    }
    const d = flowersAt(near, at);
    if (d < radius) {
      break;
    }
    t += d - radius;
    if (t > FAR) {
      return <Field flowers={casters} camera={camera} />;
    }
  }
  return <March near={near} flowers={flowers} camera={camera} start={t} />;
};

// --- The CPU ------------------------------------------------------------------

// Where each flower stands, how tall and how large, and how many petals.
// Back to front.
const GARDEN: { x: number; z: number; height: number; size: number; count: number }[] = [
  { x: -3.4, z: -3.2, height: 1.5, size: 0.55, count: 9 },
  { x: -1.1, z: -3.0, height: 1.75, size: 0.6, count: 8 },
  { x: 1.4, z: -3.3, height: 1.4, size: 0.55, count: 12 },
  { x: 3.6, z: -2.8, height: 1.65, size: 0.6, count: 7 },
  { x: -2.4, z: -1.3, height: 1.05, size: 0.5, count: 12 },
  { x: 0.2, z: -1.5, height: 1.25, size: 0.55, count: 8 },
  { x: 2.4, z: -1.1, height: 0.95, size: 0.5, count: 9 },
  { x: -1.3, z: 0.5, height: 0.7, size: 0.42, count: 7 },
  { x: 1.2, z: 0.6, height: 0.6, size: 0.4, count: 10 },
  { x: -3.0, z: 0.9, height: 0.55, size: 0.38, count: 8 },
  { x: 3.1, z: 0.8, height: 0.65, size: 0.4, count: 12 },
  { x: -2.1, z: 2.2, height: 0.5, size: 0.42, count: 10 },
  { x: 0.1, z: 2.0, height: 0.42, size: 0.38, count: 8 },
  { x: 2.0, z: 2.4, height: 0.55, size: 0.44, count: 7 },
];

export const render = ({ time, width, height }: RenderContext) => {
  const from = vec3(0, 3.1, 4.4);
  const camera = lookAt(from, vec3(0, 0.55, -1.2), vec2(width, height));
  const flowers: Flower[] = GARDEN.map(({ x, z, height: tall, size, count }, i) => {
    // Each head sways a little in the wind, and faces the camera, tipped up:
    // its frame, on the CPU.
    const sway = 0.05 * Math.sin(0.6 * time + 1.7 * i);
    const c = vec3(x + sway, tall, z);
    const n = normalize(vec3(from.x - c.x + 2 * sway, from.y - c.y + 1.6, from.z - c.z));
    const u = normalize(cross(vec3(0, 1, 0), n));
    const v = cross(n, u);
    const [outer, inner, heart] = COLORS[(5 * i) % COLORS.length].map(color);
    return { c, u, v, n, size, count, turn: 0.03 * time * (i % 2 ? 1 : -1), outer, inner, heart };
  });
  const columns = Math.ceil(width / TILE);
  const rows = Math.ceil(height / TILE);
  // Pass one, per tile: which flowers can its rays reach, and how far can they go before one could be hit?
  const tiles = compute([columns, rows], (tile) => <Tile tile={tile} flowers={flowers} camera={camera} />);
  // Pass two, per pixel: render what its tile handed over.
  const image = compute([width, height], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return { "What the pixels render": image, "What each tile handed its pixels": tiles };
};
