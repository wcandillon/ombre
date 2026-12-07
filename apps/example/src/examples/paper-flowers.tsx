import {
  abs,
  clamp,
  color,
  compute,
  dot,
  length,
  max,
  min,
  mix,
  normalize,
  smoothstep,
  useCompute,
  vec2,
  vec3,
  vec4,
  type Color,
  type List,
  type RenderContext,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

import { fold, petal } from "./flowers";

// Paper flowers: the flowers of the other examples, cut out of paper and
// standing in a field, in 3D. A flower is three layers of paper: its outer
// petals, its inner petals, and its heart, each a 2D flower given a little
// thickness. The sun casts their shadows: on the field, and on each other.
// Everything stays flat: a surface is its color in the sun, or that color
// tinted by the shadow.
//
// The picture is ray marched, in two passes. The first runs once per tile of
// 8 by 8 pixels: it keeps the flowers a cone around the tile's rays can
// reach, and marches the cone until one of them could be hit. It returns an
// element: the sky, the field, or a march that starts where the cone
// stopped. The second runs once per pixel, and renders it. See the tiles on
// the right.

// --- Parameters (edit me) -----------------------------------------------------

const SKY: Color = "#cfe3f3";
const FIELD: Color = "#efeee8";
const STEM: Color = "#008856";
/** The ink of shadows: a color in a shadow goes INK of the way towards it. */
const SHADOW: Color = "#2b1f73";
const INK = 0.32;
/** A petal turned from the sun more than this, but not away from it, takes half the ink. */
const TURNED = 0.72;

/** Towards the sun: from the left, above, a little in front. */
const LIGHT = vec3(-0.5872, 0.6524, 0.4789);
/** How sharp shadows are: their edge is about the distance to what casts them, over this. */
const HARD = 48;

// --- The flowers ----------------------------------------------------------------

interface Flower {
  /** The center of its head, and its frame: across it, up it, and out of it. */
  c: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
  /** Its radius, in units of the scene. */
  size: number;
  /** How many petals in each ring, and how far the rings have turned. */
  count: number;
  turn: number;
  /** Its colors: stem, outer petals, inner petals, heart. */
  stem: Vec4;
  outer: Vec4;
  inner: Vec4;
  heart: Vec4;
}

/** How thick the paper is, and how far a layer stands in front of the one behind: in radii of the flower. */
const PAPER = 0.018;
const LIFT = 0.07;
/**
 * How a petal is shaped: CUP raises it towards its tip, and CREASE folds it
 * along its middle, so that its two halves catch the sun differently.
 */
const CUP = 0.3;
const CREASE = 0.45;
/** How much folding stretches distances: they are divided by it. */
const STRETCH = 1.2;

/** A 2D shape, of distance `d`, made a slab of paper `half` thick on each side of z = 0. */
const slab = (d: number, z: number, half: number) => {
  "use gpu";
  const w = vec2(d, abs(z) - half);
  return min(max(w.x, w.y), 0) + length(max(w, vec2(0)));
};

/** The distances from `p` to a flower's three layers: its outer petals, its inner petals, its heart. */
const layers = (f: Flower, p: Vec3) => {
  "use gpu";
  const o = p - f.c;
  // In the flower's frame, where its radius is 1.
  const q = vec3(dot(o, f.u), dot(o, f.v), dot(o, f.n)) / f.size;
  const a = fold(q.xy, f.count, f.turn);
  const b = fold(q.xy, f.count, f.turn + 0.5);
  const outer = petal(a, {
    at: 0.52,
    halfWidth: 0.22,
    halfLength: 0.46,
    soft: 0,
    point: 0.06,
  });
  const inner = petal(b, {
    at: 0.36,
    halfWidth: 0.17,
    halfLength: 0.3,
    soft: 0.04,
    point: 0,
  });
  // Folded: a petal rises towards its tip, and from its middle to its edges.
  return (
    vec3(
      slab(outer, q.z - CUP * a.y - CREASE * a.x, PAPER) / STRETCH,
      slab(inner, q.z - LIFT - CUP * b.y - CREASE * b.x, PAPER) / STRETCH,
      slab(length(q.xy) - 0.17, q.z - 2 * LIFT - 0.06, 1.6 * PAPER),
    ) * f.size
  );
};

/** The distance from `p` to a flower's stem: from the ground to the back of its head. */
const stemOf = (f: Flower, p: Vec3) => {
  "use gpu";
  const a = vec3(f.c.x, 0, f.c.z);
  const b = f.c - f.n * (0.05 * f.size);
  const pa = p - a;
  const ba = b - a;
  const h = clamp(dot(pa, ba) / dot(ba, ba), 0, 1);
  return length(pa - ba * h) - 0.035 * f.size;
};

/**
 * The distance from `p` to the nearest flower. A head is only measured when
 * the sphere around it is nearer than what was found so far.
 */
const flowersAt = (flowers: Flower[], p: Vec3) => {
  "use gpu";
  let d = 1e9;
  for (const f of flowers) {
    d = min(d, stemOf(f, p));
    if (length(p - f.c) - 1.25 * f.size < d) {
      const l = layers(f, p);
      d = min(d, min(l.x, min(l.y, l.z)));
    }
  }
  return d;
};

/** The color of the flower nearest to `p`: of its stem, or of one of its layers. */
const colorAt = (flowers: Flower[], p: Vec3) => {
  "use gpu";
  let best = 1e9;
  let albedo = vec3(0);
  for (const f of flowers) {
    const s = stemOf(f, p);
    if (s < best) {
      best = s;
      albedo = f.stem.xyz;
    }
    const l = layers(f, p);
    if (l.x < best) {
      best = l.x;
      albedo = f.outer.xyz;
    }
    if (l.y < best) {
      best = l.y;
      albedo = f.inner.xyz;
    }
    if (l.z < best) {
      best = l.z;
      albedo = f.heart.xyz;
    }
  }
  return albedo;
};

/** Which way the flower at `p` faces: four samples, at the corners of a tetrahedron. */
const normalAt = (flowers: Flower[], p: Vec3) => {
  "use gpu";
  let n = vec3(0);
  for (let i = 0; i < 4; i++) {
    const e = vec3(i === 0 || i === 3 ? 1 : -1, i >= 2 ? 1 : -1, i === 1 || i === 3 ? 1 : -1) * 0.5773;
    n += e * flowersAt(flowers, p + e * 0.0005);
  }
  return normalize(n);
};

// --- Light --------------------------------------------------------------------

interface Look {
  sky: Vec4;
  field: Vec4;
  shadow: Vec4;
}

/** The highest a flower reaches: above it, nothing casts a shadow. */
const TOP = 2.2;

/** How much sun reaches `p`: 0 in a shadow, 1 in the open, and a pixel or so between. */
const sunAt = (flowers: Flower[], p: Vec3) => {
  "use gpu";
  let open = 1;
  let t = 0.01;
  for (let i = 0; i < 48; i++) {
    const at = p + LIGHT * t;
    if (at.y > TOP) {
      break;
    }
    const h = flowersAt(flowers, at);
    open = min(open, clamp((HARD * h) / t, 0, 1));
    if (open < 0.001) {
      break;
    }
    t += clamp(h, 0.004, 0.4);
  }
  return open;
};

/**
 * A surface at `p`, facing `n`, of color `albedo`, in flat tones: in the sun,
 * in a shadow, and between the two where it faces the sun less than `turned`.
 */
const lit = (flowers: Flower[], look: Look, p: Vec3, n: Vec3, albedo: Vec3, turned: number) => {
  "use gpu";
  const facing = dot(n, LIGHT);
  const ink = mix(albedo, look.shadow.xyz, INK);
  const day = mix(mix(albedo, ink, 0.5), albedo, smoothstep(turned - 0.02, turned + 0.02, facing));
  // Paper is thin: the side away from the sun is in the shadow.
  const sun = smoothstep(0, 0.04, facing) * sunAt(flowers, p + n * 0.002);
  return mix(ink, day, sun);
};

// --- The camera -----------------------------------------------------------------

interface Camera {
  /** The size of the picture, in pixels. */
  screen: Vec2;
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

const FOCAL = 1.8;
const FAR = 40;

/** The ray through `pixel`. */
const rayThrough = (pixel: Vec2, camera: Camera) => {
  "use gpu";
  const uv = (pixel * 2 - camera.screen) / camera.screen.y;
  return normalize(camera.forward * FOCAL + camera.right * uv.x - camera.up * uv.y);
};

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
  const radius = 1.05 * length(vec2(0.5 * f.c.y + 1.25 * f.size, 1.25 * f.size));
  const o = middle - from;
  const along = dot(o, dir);
  return length(o - dir * along) < radius + base + max(along, 0) * spread * 1.05;
};

const Sky = ({ look }: { look: Look }) => {
  "use gpu";
  return look.sky;
};

/** The field, where no flower is in the way: a plane, lit by the sun or not. `flowers` are the ones whose shadows can reach it. */
const Field = ({ flowers, look, camera }: { flowers: Flower[]; look: Look; camera: Camera }) => {
  "use gpu";
  const { p } = useCompute();
  const dir = rayThrough(p + 0.5, camera);
  if (dir.y > -0.0001) {
    return look.sky;
  }
  const at = camera.eye + dir * (-camera.eye.y / dir.y);
  return vec4(lit(flowers, look, at, vec3(0, 1, 0), look.field.xyz, 0), 1);
};

/**
 * A march through the flowers its tile kept, from where the tile's cone
 * stopped, to the field. Where a ray passes within a pixel of the edge of a
 * flower, that edge is mixed in: the nearer, the more.
 */
const March = ({
  near,
  flowers,
  look,
  camera,
  start,
}: {
  near: Flower[];
  flowers: Flower[];
  look: Look;
  camera: Camera;
  start: number;
}) => {
  "use gpu";
  const { p } = useCompute();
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
  let rgb = look.sky.xyz;
  if (hit) {
    const at = eye + dir * t;
    rgb = lit(flowers, look, at, normalAt(near, at), colorAt(near, at), TURNED);
  } else if (dir.y < 0) {
    rgb = lit(flowers, look, eye + dir * field, vec3(0, 1, 0), look.field.xyz, 0);
  }
  if (edge < 1) {
    const at = eye + dir * edgeAt;
    const passed = lit(flowers, look, at, normalAt(near, at), colorAt(near, at), TURNED);
    rgb = mix(rgb, passed, 1 - edge);
  }
  return vec4(rgb, 1);
};

// Runs once per tile. It keeps the flowers its cone can reach, and marches
// the cone through them until one could be hit. It returns the rest of the
// program for the tile's pixels. Where they only see the field, it keeps the
// flowers whose shadows can fall on the patch of field they see: the cone
// from there towards the sun.
const Tile = ({ tile, flowers, look, camera }: { tile: Vec2; flowers: Flower[]; look: Look; camera: Camera }) => {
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
      return <Sky look={look} />;
    }
    return <Field flowers={casters} look={look} camera={camera} />;
  }
  let t = 0;
  for (let i = 0; i < 48; i++) {
    const at = camera.eye + dir * t;
    const radius = t * spread;
    // Every ray of the tile has met the field, before any flower.
    if (at.y < -radius) {
      return <Field flowers={casters} look={look} camera={camera} />;
    }
    const d = flowersAt(near, at);
    if (d < radius) {
      break;
    }
    t += d - radius;
    if (t > FAR) {
      return <Field flowers={casters} look={look} camera={camera} />;
    }
  }
  return <March near={near} flowers={flowers} look={look} camera={camera} start={t} />;
};

// --- The CPU ------------------------------------------------------------------

type Triple = [number, number, number];
const sub = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Triple, b: Triple): Triple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Triple): Triple => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const toVec3 = (a: Triple) => vec3(a[0], a[1], a[2]);

/** A camera at `eye`, looking at `target`. */
const lookAt = (eye: Triple, target: Triple, screen: Vec2): Camera => {
  const forward = unit(sub(target, eye));
  const right = unit(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  return { screen, eye: toVec3(eye), right: toVec3(right), up: toVec3(up), forward: toVec3(forward) };
};

// The colors of a flower: its outer petals, its inner petals, its heart.
const COLORS: [Color, Color, Color][] = [
  ["#ff68d9", "#ff3399", "#ffc200"],
  ["#fffaf2", "#ff9ad5", "#ffc200"],
  ["#ffc200", "#ff9300", "#f01f25"],
  ["#ff9300", "#ff6a00", "#ffc200"],
  ["#f01f25", "#b40709", "#ffc200"],
  ["#72bcfa", "#3893ff", "#fffaf2"],
];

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
  const from: Triple = [0, 3.1, 4.4];
  const camera = lookAt(from, [0, 0.55, -1.2], vec2(width, height));
  const look: Look = { sky: color(SKY), field: color(FIELD), shadow: color(SHADOW) };
  const stem = color(STEM);
  const flowers: Flower[] = GARDEN.map(({ x, z, height: tall, size, count }, i) => {
    // Each head sways a little in the wind, and faces the camera, tipped up.
    const sway = 0.05 * Math.sin(0.6 * time + 1.7 * i);
    const c: Triple = [x + sway, tall, z];
    const n = unit([from[0] - c[0] + 2 * sway, from[1] - c[1] + 1.6, from[2] - c[2]]);
    const u = unit(cross([0, 1, 0], n));
    const v = cross(n, u);
    const [outer, inner, heart] = COLORS[(5 * i) % COLORS.length].map(color);
    return {
      c: toVec3(c),
      u: toVec3(u),
      v: toVec3(v),
      n: toVec3(n),
      size,
      count,
      turn: 0.03 * time * (i % 2 ? 1 : -1),
      stem,
      outer,
      inner,
      heart,
    };
  });
  const columns = Math.ceil(width / TILE);
  const rows = Math.ceil(height / TILE);
  // Pass one, per tile: which flowers can its rays reach, and how far can they go before one could be hit?
  const tiles = compute([columns, rows], (tile) => <Tile tile={tile} flowers={flowers} look={look} camera={camera} />);
  // Pass two, per pixel: render what its tile handed over.
  const image = compute([width, height], (p) => {
    "use gpu";
    return tiles.at(p / TILE);
  });
  return { "What the pixels render": image, "What each tile handed its pixels": tiles };
};
