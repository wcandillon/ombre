// Paper Flowers' scene: the flowers of the other examples, cut out of paper
// and standing in a field, in 3D, and the sun that lights them. A flower is
// three layers of paper: its outer petals, its inner petals, and its heart,
// each a 2D flower of ./flowers given a little thickness. Everything stays
// flat: a surface is its color in the sun, or that color tinted by the
// shadow. The example marches rays through it.

import {
  abs,
  clamp,
  color,
  cross,
  dot,
  length,
  max,
  min,
  mix,
  normalize,
  smoothstep,
  vec2,
  vec3,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

import { fold, petal } from "./flowers";

// --- Parameters (edit me) -----------------------------------------------------

const STEM = color("#008856");
/** The ink of shadows: a color in a shadow goes INK of the way towards it. */
const SHADOW = color("#2b1f73");
const INK = 0.32;
/** A petal turned from the sun more than this, but not away from it, takes half the ink. */
export const TURNED = 0.72;

/** Towards the sun: from the left, above, a little in front. */
export const LIGHT = vec3(-0.5872, 0.6524, 0.4789);
/** How sharp shadows are: their edge is about the distance to what casts them, over this. */
export const HARD = 48;

// --- The flowers ----------------------------------------------------------------

export interface Flower {
  /** The center of its head, and its frame: across it, up it, and out of it. */
  c: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
  /** Its radius, in units of the scene: its head reaches HEAD of them. */
  size: number;
  /** How many petals in each ring, and how far the rings have turned. */
  count: number;
  turn: number;
  /** Its colors: outer petals, inner petals, heart. */
  outer: Vec4;
  inner: Vec4;
  heart: Vec4;
}

/** How far a flower's head reaches from its center, folded petals included, in radii. */
export const HEAD = 1.25;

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
export const flowersAt = (flowers: Flower[], p: Vec3) => {
  "use gpu";
  let d = 1e9;
  for (const f of flowers) {
    d = min(d, stemOf(f, p));
    if (length(p - f.c) - HEAD * f.size < d) {
      const l = layers(f, p);
      d = min(d, min(l.x, min(l.y, l.z)));
    }
  }
  return d;
};

/** The color of the flower nearest to `p`: of its stem, or of one of its layers. */
export const colorAt = (flowers: Flower[], p: Vec3) => {
  "use gpu";
  let best = 1e9;
  let albedo = vec3(0);
  for (const f of flowers) {
    const s = stemOf(f, p);
    if (s < best) {
      best = s;
      albedo = STEM.xyz;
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
export const normalAt = (flowers: Flower[], p: Vec3) => {
  "use gpu";
  let n = vec3(0);
  for (let i = 0; i < 4; i++) {
    const e = vec3(i === 0 || i === 3 ? 1 : -1, i >= 2 ? 1 : -1, i === 1 || i === 3 ? 1 : -1) * 0.5773;
    n += e * flowersAt(flowers, p + e * 0.0005);
  }
  return normalize(n);
};

// --- Light --------------------------------------------------------------------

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
 * `flowers` are the ones that can cast a shadow on it.
 */
export const lit = (flowers: Flower[], p: Vec3, n: Vec3, albedo: Vec3, turned: number) => {
  "use gpu";
  const facing = dot(n, LIGHT);
  const ink = mix(albedo, SHADOW.xyz, INK);
  const day = mix(mix(albedo, ink, 0.5), albedo, smoothstep(turned - 0.02, turned + 0.02, facing));
  // Paper is thin: the side away from the sun is in the shadow.
  const sun = smoothstep(0, 0.04, facing) * sunAt(flowers, p + n * 0.002);
  return mix(ink, day, sun);
};

// --- The camera -----------------------------------------------------------------

export interface Camera {
  /** The size of the picture, in pixels. */
  screen: Vec2;
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

export const FOCAL = 1.8;
export const FAR = 40;

/** A camera at `eye`, looking at `target`. Runs on the CPU. */
export const lookAt = (eye: Vec3, target: Vec3, screen: Vec2): Camera => {
  const forward = normalize(vec3(target.x - eye.x, target.y - eye.y, target.z - eye.z));
  const right = normalize(cross(forward, vec3(0, 1, 0)));
  const up = cross(right, forward);
  return { screen, eye, right, up, forward };
};

/** The ray through `pixel`. */
export const rayThrough = (pixel: Vec2, camera: Camera) => {
  "use gpu";
  const uv = (pixel * 2 - camera.screen) / camera.screen.y;
  return normalize(camera.forward * FOCAL + camera.right * uv.x - camera.up * uv.y);
};
