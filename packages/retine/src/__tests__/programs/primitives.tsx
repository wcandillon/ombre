// Forked from https://compute.toys/view/2161

import {
  abs,
  clamp,
  compute,
  dot,
  exp,
  fract,
  length,
  max,
  min,
  mix,
  normalize,
  pow,
  reflect,
  sign,
  sin,
  smoothstep,
  sqrt,
  useCompute,
  vec2,
  vec3,
  vec4,
  type RenderContext,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

// Raymarching primitives: twenty-two solids on a checkered floor, each one a
// distance function, lit by a sun and a sky, with soft shadows and ambient
// occlusion. A port of "Raymarching - Primitives" by Inigo Quilez
// (https://www.shadertoy.com/view/Xds3zN), by way of AICDG on compute.toys.
//
// In the original, the scene is one function that calls every primitive in
// turn, by columns, each behind a bounding box. Here, a primitive is a closure
// made on the CPU, and the scene is an array of them: each thing is skipped
// when the sphere around it is further than the nearest thing found so far.

// --- Parameters (edit me) -----------------------------------------------------

/** Antialiasing: AA × AA rays per pixel. 1 is fastest, the original uses 3. */
const AA: number = 2;
/** How fast the camera turns around the scene, in radians per second. */
const ORBIT_SPEED = 0.15;
/** The distance from the eye to the picture: larger is a narrower view. */
const FOCAL = 2.5;
/** How far a ray goes before it gives up on the primitives. */
const FAR = 20;
/**
 * The highest picture, in pixels: 1024 by 576 at 16:9. Every pixel marches
 * AA × AA rays, each with two shadows: the playground asks for more on a large
 * screen, and gets this.
 */
const MAX_HEIGHT = 576;

// --- The primitives -----------------------------------------------------------

// A solid is a function of a point, relative to where the thing stands, that
// returns a distance: negative inside.
type Solid = (p: Vec3) => number;

interface Thing {
  /** Where it stands. */
  at: Vec3;
  /** The radius of a sphere around `at` that contains it. */
  reach: number;
  solid: Solid;
  /** Its color: a hue picked by a number. */
  material: number;
}

const ndot = (a: Vec2, b: Vec2) => {
  "use gpu";
  return a.x * b.x - a.y * b.y;
};

/** The distance to a 2D box, from where `d` says each side is. */
const outside2 = (d: Vec2) => {
  "use gpu";
  return min(max(d.x, d.y), 0) + length(max(d, 0));
};

const sphere = ({ r }: { r: number }): Solid => (p) => {
  "use gpu";
  return length(p) - r;
};

const box = ({ b }: { b: Vec3 }): Solid => (p) => {
  "use gpu";
  const d = abs(p) - b;
  return min(max(d.x, max(d.y, d.z)), 0) + length(max(d, 0));
};

/** The edges of a box, `e` thick. */
const boxFrame = ({ b, e }: { b: Vec3; e: number }): Solid => (p) => {
  "use gpu";
  const s = abs(p) - b;
  const q = abs(s + e) - e;
  return min(
    min(
      length(max(vec3(s.x, q.y, q.z), 0)) + min(max(s.x, max(q.y, q.z)), 0),
      length(max(vec3(q.x, s.y, q.z), 0)) + min(max(q.x, max(s.y, q.z)), 0),
    ),
    length(max(vec3(q.x, q.y, s.z), 0)) + min(max(q.x, max(q.y, s.z)), 0),
  );
};

/** Not an exact distance: close enough to march. */
const ellipsoid = ({ r }: { r: Vec3 }): Solid => (p) => {
  "use gpu";
  const k0 = length(p / r);
  const k1 = length(p / (r * r));
  return (k0 * (k0 - 1)) / k1;
};

/** A ring that stands on its edge, around the z axis. */
const torus = ({ t }: { t: Vec2 }): Solid => (p) => {
  "use gpu";
  return length(vec2(length(p.xy) - t.x, p.z)) - t.y;
};

/** A ring cut open: `sc` is the sine and cosine of the angle it keeps. Upside down. */
const cappedTorus = ({ sc, ra, rb }: { sc: Vec2; ra: number; rb: number }): Solid => (p) => {
  "use gpu";
  const q = vec2(abs(p.x), -p.y);
  const k = sc.y * q.x > sc.x * q.y ? dot(q, sc) : length(q);
  return sqrt(dot(p, p) + ra * ra - 2 * ra * k) - rb;
};

const hexPrism = ({ h }: { h: Vec2 }): Solid => (p) => {
  "use gpu";
  const k = vec3(-0.8660254, 0.5, 0.57735);
  const a = abs(p);
  const xy = a.xy - vec2(k.x, k.y) * (2 * min(dot(vec2(k.x, k.y), a.xy), 0));
  return outside2(
    vec2(
      length(xy - vec2(clamp(xy.x, -k.z * h.x, k.z * h.x), h.x)) * sign(xy.y - h.x),
      a.z - h.y,
    ),
  );
};

const octogonPrism = ({ r, h }: { r: number; h: number }): Solid => (p) => {
  "use gpu";
  // cos(π/8), sin(π/8), tan(π/8).
  const k = vec3(-0.9238795325, 0.3826834323, 0.4142135623);
  const a = abs(p);
  // Two reflections fold the octagon onto one of its sides.
  let xy = a.xy;
  xy -= vec2(k.x, k.y) * (2 * min(dot(vec2(k.x, k.y), xy), 0));
  xy -= vec2(-k.x, k.y) * (2 * min(dot(vec2(-k.x, k.y), xy), 0));
  xy -= vec2(clamp(xy.x, -k.z * r, k.z * r), r);
  return outside2(vec2(length(xy) * sign(xy.y), a.z - h));
};

/** A segment from `a` to `b`, `r` thick. */
const capsule = ({ a, b, r }: { a: Vec3; b: Vec3; r: number }): Solid => (p) => {
  "use gpu";
  const pa = p - a;
  const ba = b - a;
  const h = clamp(dot(pa, ba) / dot(ba, ba), 0, 1);
  return length(pa - ba * h) - r;
};

/** Two spheres, of radii `r1` and `r2`, `h` above each other, and the cone that joins them. */
const roundCone = ({ r1, r2, h }: { r1: number; r2: number; h: number }): Solid => (p) => {
  "use gpu";
  const q = vec2(length(p.xz), p.y);
  const b = (r1 - r2) / h;
  const a = sqrt(1 - b * b);
  const k = dot(q, vec2(-b, a));
  if (k < 0) {
    return length(q) - r1;
  }
  if (k > a * h) {
    return length(q - vec2(0, h)) - r2;
  }
  return dot(q, vec2(a, b)) - r1;
};

/** The same, from `a` to `b`, with a single square root. */
const roundConeBetween = ({ a, b, r1, r2 }: { a: Vec3; b: Vec3; r1: number; r2: number }): Solid => (p) => {
  "use gpu";
  // What only depends on the shape.
  const ba = b - a;
  const l2 = dot(ba, ba);
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  // What depends on the point.
  const pa = p - a;
  const y = dot(pa, ba);
  const z = y - l2;
  const side = pa * l2 - ba * y;
  const x2 = dot(side, side);
  const y2 = y * y * l2;
  const z2 = z * z * l2;
  const k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) {
    return sqrt(x2 + z2) * il2 - r2;
  }
  if (sign(y) * a2 * y2 < k) {
    return sqrt(x2 + y2) * il2 - r1;
  }
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
};

const triPrism = ({ h }: { h: Vec2 }): Solid => (p) => {
  "use gpu";
  const k = 1.7320508;
  const scale = h.x * 0.5 * k;
  let q = p.xy / scale;
  q = vec2(abs(q.x) - 1, q.y + 1 / k);
  if (q.x + k * q.y > 0) {
    q = vec2(q.x - k * q.y, -k * q.x - q.y) / 2;
  }
  q.x -= clamp(q.x, -2, 0);
  const d1 = length(q) * sign(-q.y) * scale;
  const d2 = abs(p.z) - h.y;
  return length(max(vec2(d1, d2), 0)) + min(max(d1, d2), 0);
};

/** Upright: `h` is its radius and half its height. */
const cylinder = ({ h }: { h: Vec2 }): Solid => (p) => {
  "use gpu";
  return outside2(abs(vec2(length(p.xz), p.y)) - h);
};

/** From `a` to `b`, `r` thick. */
const cylinderBetween = ({ a, b, r }: { a: Vec3; b: Vec3; r: number }): Solid => (p) => {
  "use gpu";
  const pa = p - a;
  const ba = b - a;
  const baba = dot(ba, ba);
  const paba = dot(pa, ba);
  const x = length(pa * baba - ba * paba) - r * baba;
  const y = abs(paba - baba * 0.5) - baba * 0.5;
  const x2 = x * x;
  const y2 = y * y * baba;
  const d =
    max(x, y) < 0
      ? -min(x2, y2)
      : (x > 0 ? x2 : 0) + (y > 0 ? y2 : 0);
  return (sign(d) * sqrt(abs(d))) / baba;
};

/** Its tip at the origin, `h` deep: `c` is the sine and cosine of its angle. */
const cone = ({ c, h }: { c: Vec2; h: number }): Solid => (p) => {
  "use gpu";
  const q = (vec2(c.x, -c.y) * h) / c.y;
  const w = vec2(length(p.xz), p.y);
  const a = w - q * clamp(dot(w, q) / dot(q, q), 0, 1);
  const b = w - q * vec2(clamp(w.x / q.x, 0, 1), 1);
  const k = sign(q.y);
  const d = min(dot(a, a), dot(b, b));
  const s = max(k * (w.x * q.y - w.y * q.x), k * (w.y - q.y));
  return sqrt(d) * sign(s);
};

/** Upright, `h` high on each side of the origin, from radius `r1` to `r2`. */
const cappedCone = ({ h, r1, r2 }: { h: number; r1: number; r2: number }): Solid => (p) => {
  "use gpu";
  const q = vec2(length(p.xz), p.y);
  const k1 = vec2(r2, h);
  const k2 = vec2(r2 - r1, 2 * h);
  const ca = vec2(q.x - min(q.x, q.y < 0 ? r1 : r2), abs(q.y) - h);
  const cb = q - k1 + k2 * clamp(dot(k1 - q, k2) / dot(k2, k2), 0, 1);
  const s = cb.x < 0 && ca.y < 0 ? -1 : 1;
  return s * sqrt(min(dot(ca, ca), dot(cb, cb)));
};

/** From `a`, of radius `ra`, to `b`, of radius `rb`. */
const cappedConeBetween = ({ a, b, ra, rb }: { a: Vec3; b: Vec3; ra: number; rb: number }): Solid => (p) => {
  "use gpu";
  const rba = rb - ra;
  const baba = dot(b - a, b - a);
  const papa = dot(p - a, p - a);
  const paba = dot(p - a, b - a) / baba;
  const x = sqrt(papa - paba * paba * baba);
  const cax = max(0, x - (paba < 0.5 ? ra : rb));
  const cay = abs(paba - 0.5) - 0.5;
  const k = rba * rba + baba;
  const f = clamp((rba * (x - ra) + paba * baba) / k, 0, 1);
  const cbx = x - ra - f * rba;
  const cby = paba - f;
  const s = cbx < 0 && cay < 0 ? -1 : 1;
  return s * sqrt(min(cax * cax + cay * cay * baba, cbx * cbx + cby * cby * baba));
};

/** The part of a ball of radius `ra` inside a cone: `c` is the sine and cosine of its angle. */
const solidAngle = ({ c, ra }: { c: Vec2; ra: number }): Solid => (p) => {
  "use gpu";
  const q = vec2(length(p.xz), p.y);
  const l = length(q) - ra;
  const m = length(q - c * clamp(dot(q, c), 0, ra));
  return max(l, m * sign(c.y * q.x - c.x * q.y));
};

const octahedron = ({ s }: { s: number }): Solid => (p) => {
  "use gpu";
  const a = abs(p);
  const m = a.x + a.y + a.z - s;
  let q = a;
  if (3 * a.x < m) {
    q = a;
  } else if (3 * a.y < m) {
    q = vec3(a.y, a.z, a.x);
  } else if (3 * a.z < m) {
    q = vec3(a.z, a.x, a.y);
  } else {
    return m * 0.57735027;
  }
  const k = clamp(0.5 * (q.z - q.y + s), 0, s);
  return length(vec3(q.x, q.y - s + k, q.z - k));
};

/** A square base of side 1, and a tip `h` above it. */
const pyramid = ({ h }: { h: number }): Solid => (p) => {
  "use gpu";
  const m2 = h * h + 0.25;
  // Symmetry: one eighth of it is enough.
  let xz = abs(p.xz);
  xz = xz.y > xz.x ? xz.yx : xz;
  xz -= 0.5;
  // Into the plane of a face.
  const q = vec3(xz.y, h * p.y - 0.5 * xz.x, h * xz.x + 0.5 * p.y);
  const s = max(-q.x, 0);
  const t = clamp((q.y - 0.5 * xz.y) / (m2 + 0.25), 0, 1);
  const a = m2 * (q.x + s) * (q.x + s) + q.y * q.y;
  const b = m2 * (q.x + 0.5 * t) * (q.x + 0.5 * t) + (q.y - m2 * t) * (q.y - m2 * t);
  const d2 = min(q.y, -q.x * m2 - q.y * 0.5) > 0 ? 0 : min(a, b);
  // Back to 3D, with a scale and a sign.
  return sqrt((d2 + q.z * q.z) / m2) * sign(max(q.z, -p.y));
};

/** A rhombus of half-diagonals `la` and `lb`, `h` thick, its corners `ra` round. Standing up. */
const rhombus = ({ la, lb, h, ra }: { la: number; lb: number; h: number; ra: number }): Solid => (p) => {
  "use gpu";
  const a = abs(p);
  const b = vec2(la, lb);
  const f = clamp(ndot(b, b - a.xy * 2) / dot(b, b), -1, 1);
  const q = vec2(
    length(a.xy - b * vec2(1 - f, 1 + f) * 0.5) * sign(a.x * b.y + a.y * b.x - b.x * b.y) - ra,
    a.z - h,
  );
  return outside2(q);
};

/** An arc of radius `r` whose ends go on `le` straight: `c` is the cosine and sine of where it opens. */
const horseshoe = ({ c, r, le, w }: { c: Vec2; r: number; le: number; w: Vec2 }): Solid => (p) => {
  "use gpu";
  const x = abs(p.x);
  const l = length(vec2(x, p.y));
  let q = vec2(-c.x * x + c.y * p.y, c.y * x + c.x * p.y);
  q = vec2(q.y > 0 || q.x > 0 ? q.x : l * sign(-c.x), q.x > 0 ? q.y : l);
  q = vec2(q.x, abs(q.y - r)) - vec2(le, 0);
  const d = abs(vec2(length(max(q, 0)) + min(0, max(q.x, q.y)), p.z)) - w;
  return outside2(d);
};

// --- The scene ----------------------------------------------------------------

/** The distance to the nearest thing, the floor included, and its material (0 for the floor). */
const map = (things: Thing[], pos: Vec3) => {
  "use gpu";
  let res = vec2(pos.y, 0);
  for (const { at, reach, solid, material } of things) {
    const p = pos - at;
    // Further than what is already found: no need to ask the solid.
    if (length(p) - reach < res.x) {
      const d = solid(p);
      if (d < res.x) {
        res = vec2(d, material);
      }
    }
  }
  return res;
};

/** Where a ray enters and leaves a box of half-size `rad`, around the origin. */
const boxHits = (ro: Vec3, rd: Vec3, rad: Vec3) => {
  "use gpu";
  const m = 1 / rd;
  const n = m * ro;
  const k = abs(m) * rad;
  const t1 = -n - k;
  const t2 = -n + k;
  return vec2(max(max(t1.x, t1.y), t1.z), min(min(t2.x, t2.y), t2.z));
};

/** How far the ray goes, and the material it hits: -1 for none. */
const raycast = (things: Thing[], ro: Vec3, rd: Vec3) => {
  "use gpu";
  let res = vec2(-1, -1);
  let tmin = 1;
  let tmax = FAR;
  // The floor is a plane: no need to march it.
  const floor = -ro.y / rd.y;
  if (floor > 0) {
    tmax = min(tmax, floor);
    res = vec2(floor, 1);
  }
  // The primitives are marched, only inside the box around all of them.
  const tb = boxHits(ro - vec3(0, 0.4, -0.5), rd, vec3(2.5, 0.41, 3));
  if (tb.x < tb.y && tb.y > 0 && tb.x < tmax) {
    tmin = max(tb.x, tmin);
    tmax = min(tb.y, tmax);
    let t = tmin;
    for (let i = 0; i < 70 && t < tmax; i++) {
      const h = map(things, ro + rd * t);
      if (abs(h.x) < 0.0001 * t) {
        res = vec2(t, h.y);
        break;
      }
      t += h.x;
    }
  }
  return res;
};

/** How much light gets from `rd` to `ro`: 0 in the shadow, 1 in the open. */
const softShadow = (things: Thing[], ro: Vec3, rd: Vec3, mint: number, maxt: number) => {
  "use gpu";
  let tmax = maxt;
  // Nothing is higher than 0.8: past that plane, the ray is in the open.
  const top = (0.8 - ro.y) / rd.y;
  if (top > 0) {
    tmax = min(tmax, top);
  }
  let res = 1;
  let t = mint;
  for (let i = 0; i < 24; i++) {
    const h = map(things, ro + rd * t).x;
    res = min(res, clamp((8 * h) / t, 0, 1));
    t += clamp(h, 0.01, 0.2);
    if (res < 0.004 || t > tmax) {
      break;
    }
  }
  res = clamp(res, 0, 1);
  return res * res * (3 - 2 * res);
};

/** The normal, from four samples at the corners of a tetrahedron. */
const normalAt = (things: Thing[], pos: Vec3) => {
  "use gpu";
  // A loop rather than four calls, so that the scene is not inlined four times.
  let n = vec3(0);
  for (let i = 0; i < 4; i++) {
    const e =
      vec3(
        i === 0 || i === 3 ? 1 : -1,
        i >= 2 ? 1 : -1,
        i === 1 || i === 3 ? 1 : -1,
      ) * 0.5773;
    n += e * map(things, pos + e * 0.0005).x;
  }
  return normalize(n);
};

/** Ambient occlusion: how much of the scene is close, along the normal. */
const occlusion = (things: Thing[], pos: Vec3, nor: Vec3) => {
  "use gpu";
  let occ = 0;
  let sca = 1;
  for (let i = 0; i < 5; i++) {
    const h = 0.01 + (0.12 * i) / 4;
    const d = map(things, pos + nor * h).x;
    occ += (h - d) * sca;
    sca *= 0.95;
    if (occ > 0.35) {
      break;
    }
  }
  return clamp(1 - 3 * occ, 0, 1) * (0.5 + 0.5 * nor.y);
};

/**
 * A checkerboard, averaged over the footprint of the pixel (`dpdx`, `dpdy`):
 * it stays sharp near the camera and turns grey far away, without aliasing.
 */
const checkers = (p: Vec2, dpdx: Vec2, dpdy: Vec2) => {
  "use gpu";
  const w = abs(dpdx) + abs(dpdy) + 0.001;
  const i =
    ((abs(fract((p - w * 0.5) * 0.5) - 0.5) - abs(fract((p + w * 0.5) * 0.5) - 0.5)) * 2) / w;
  return 0.5 - 0.5 * i.x * i.y;
};

const SKY = vec3(0.7, 0.7, 0.9);
const SUN = vec3(1.3, 1, 0.7);

/** The color seen along `rd`. `rdx` and `rdy` are the rays of the next pixels, for the floor. */
const shade = (things: Thing[], ro: Vec3, rd: Vec3, rdx: Vec3, rdy: Vec3) => {
  "use gpu";
  let col = SKY - max(rd.y, 0) * 0.3;
  const res = raycast(things, ro, rd);
  const t = res.x;
  const m = res.y;
  if (m > -0.5) {
    const pos = ro + rd * t;
    const nor = m < 1.5 ? vec3(0, 1, 0) : normalAt(things, pos);
    const mirror = reflect(rd, nor);

    // The material: a hue from its number.
    col = sin(vec3(0, 1, 2) + m * 2) * 0.2 + 0.2;
    let ks = 1;
    if (m < 1.5) {
      // The footprint of the pixel, projected on the floor.
      const dpdx = (rd / rd.y - rdx / rdx.y) * ro.y;
      const dpdy = (rd / rd.y - rdy / rdy.y) * ro.y;
      const f = checkers(pos.xz * 3, dpdx.xz * 3, dpdy.xz * 3);
      col = vec3(0.15 + f * 0.05);
      ks = 0.4;
    }

    const occ = occlusion(things, pos, nor);
    let lin = vec3(0);

    // The sun.
    const lig = normalize(vec3(-0.5, 0.4, -0.6));
    const hal = normalize(lig - rd);
    const sunDif = clamp(dot(nor, lig), 0, 1) * softShadow(things, pos, lig, 0.02, 2.5);
    const sunSpe =
      pow(clamp(dot(nor, hal), 0, 1), 16) *
      sunDif *
      (0.04 + 0.96 * pow(clamp(1 - dot(hal, lig), 0, 1), 5));
    lin += col * SUN * (2.2 * sunDif);
    lin += SUN * (5 * sunSpe * ks);

    // The sky.
    const skyDif = sqrt(clamp(0.5 + 0.5 * nor.y, 0, 1)) * occ;
    const skySpe =
      smoothstep(-0.2, 0.2, mirror.y) *
      skyDif *
      (0.04 + 0.96 * pow(clamp(1 + dot(nor, rd), 0, 1), 5)) *
      softShadow(things, pos, mirror, 0.02, 2.5);
    lin += col * vec3(0.4, 0.6, 1.15) * (0.6 * skyDif);
    lin += vec3(0.4, 0.6, 1.3) * (2 * skySpe * ks);

    // The light that bounces back from behind.
    const backDif =
      clamp(dot(nor, normalize(vec3(0.5, 0, 0.6))), 0, 1) * clamp(1 - pos.y, 0, 1) * occ;
    lin += col * (0.55 * 0.25 * backDif);

    // Light under the surface, at grazing angles.
    const sss = pow(clamp(1 + dot(nor, rd), 0, 1), 2) * occ;
    lin += col * (0.25 * sss);

    // Fog.
    col = mix(lin, SKY, 1 - exp(-0.0001 * t * t * t));
  }
  return clamp(col, 0, 1);
};

/** Where the camera is, and where it looks. */
interface Camera {
  eye: Vec3;
  forward: Vec3;
  side: Vec3;
  up: Vec3;
}

/** The ray through a point of the picture, from -1 to 1 vertically. */
const rayThrough = (camera: Camera, uv: Vec2) => {
  "use gpu";
  return normalize(camera.side * uv.x + camera.up * uv.y + camera.forward * FOCAL);
};

const Primitives = ({ things, camera }: { things: Thing[]; camera: Camera }) => {
  "use gpu";
  const { globalInvocationId, gridSize } = useCompute();
  const p = globalInvocationId + 0.5;
  // From the bottom left, as in the original.
  const frag = vec2(p.x, gridSize.y - p.y);
  let total = vec3(0);
  for (let m = 0; m < AA; m++) {
    for (let n = 0; n < AA; n++) {
      const o = (vec2(m, n) + 0.5) / AA - 0.5;
      const rd = rayThrough(camera, ((frag + o) * 2 - gridSize) / gridSize.y);
      // The rays of the next pixels, to filter the checkerboard.
      const rdx = rayThrough(camera, ((frag + vec2(1, 0)) * 2 - gridSize) / gridSize.y);
      const rdy = rayThrough(camera, ((frag + vec2(0, 1)) * 2 - gridSize) / gridSize.y);
      total += shade(things, camera.eye, rd, rdx, rdy);
    }
  }
  total /= AA * AA;
  // On compute.toys the page turns these linear colors into sRGB. The
  // playground shows them as they are, so the gamma of the Shadertoy is back.
  return vec4(pow(total, 0.4545), 1);
};

// --- The CPU ------------------------------------------------------------------

/** Every primitive, in five columns. */
const scene = (): Thing[] => [
  // x = -2
  { at: vec3(-2, 0.25, 0), reach: 0.25, solid: sphere({ r: 0.25 }), material: 26.9 },
  {
    at: vec3(-2, 0.25, 1),
    reach: 0.45,
    solid: rhombus({ la: 0.15, lb: 0.25, h: 0.04, ra: 0.08 }),
    material: 17,
  },
  // x = 0
  {
    at: vec3(0, 0.3, 1),
    reach: 0.35,
    solid: cappedTorus({ sc: vec2(0.866025, -0.5), ra: 0.25, rb: 0.05 }),
    material: 25,
  },
  {
    at: vec3(0, 0.25, 0),
    reach: 0.45,
    solid: boxFrame({ b: vec3(0.3, 0.25, 0.2), e: 0.025 }),
    material: 16.9,
  },
  { at: vec3(0, 0.45, -1), reach: 0.6, solid: cone({ c: vec2(0.6, 0.8), h: 0.45 }), material: 55 },
  {
    at: vec3(0, 0.25, -2),
    reach: 0.4,
    solid: cappedCone({ h: 0.25, r1: 0.25, r2: 0.1 }),
    material: 13.67,
  },
  {
    at: vec3(0, 0, -3),
    reach: 0.45,
    solid: solidAngle({ c: vec2(0.6, 0.8), ra: 0.4 }),
    material: 49.13,
  },
  // x = 1
  { at: vec3(1, 0.3, 1), reach: 0.35, solid: torus({ t: vec2(0.25, 0.05) }), material: 7.1 },
  { at: vec3(1, 0.25, 0), reach: 0.45, solid: box({ b: vec3(0.3, 0.25, 0.1) }), material: 3 },
  {
    at: vec3(1, 0, -1),
    reach: 0.6,
    solid: capsule({ a: vec3(-0.1, 0.1, -0.1), b: vec3(0.2, 0.4, 0.2), r: 0.1 }),
    material: 31.9,
  },
  { at: vec3(1, 0.25, -2), reach: 0.35, solid: cylinder({ h: vec2(0.15, 0.25) }), material: 8 },
  { at: vec3(1, 0.2, -3), reach: 0.3, solid: hexPrism({ h: vec2(0.2, 0.05) }), material: 18.4 },
  // x = -1
  { at: vec3(-1, -0.6, -3), reach: 1.25, solid: pyramid({ h: 1 }), material: 13.56 },
  { at: vec3(-1, 0.15, -2), reach: 0.4, solid: octahedron({ s: 0.35 }), material: 23.56 },
  { at: vec3(-1, 0.15, -1), reach: 0.4, solid: triPrism({ h: vec2(0.3, 0.05) }), material: 43.5 },
  {
    at: vec3(-1, 0.25, 0),
    reach: 0.3,
    solid: ellipsoid({ r: vec3(0.2, 0.25, 0.05) }),
    material: 43.17,
  },
  {
    at: vec3(-1, 0.25, 1),
    reach: 0.6,
    solid: horseshoe({
      c: vec2(Math.cos(1.3), Math.sin(1.3)),
      r: 0.2,
      le: 0.3,
      w: vec2(0.03, 0.08),
    }),
    material: 11.5,
  },
  // x = 2
  { at: vec3(2, 0.2, -3), reach: 0.3, solid: octogonPrism({ r: 0.2, h: 0.05 }), material: 51.8 },
  {
    at: vec3(2, 0.14, -2),
    reach: 0.55,
    solid: cylinderBetween({ a: vec3(0.1, -0.1, 0), b: vec3(-0.2, 0.35, 0.1), r: 0.08 }),
    material: 31.2,
  },
  {
    at: vec3(2, 0.09, -1),
    reach: 0.65,
    solid: cappedConeBetween({ a: vec3(0.1, 0, 0), b: vec3(-0.2, 0.4, 0.1), ra: 0.15, rb: 0.05 }),
    material: 46.1,
  },
  {
    at: vec3(2, 0.15, 0),
    reach: 0.55,
    solid: roundConeBetween({ a: vec3(0.1, 0, 0), b: vec3(-0.1, 0.35, 0.1), r1: 0.15, r2: 0.05 }),
    material: 51.7,
  },
  { at: vec3(2, 0.2, 1), reach: 0.45, solid: roundCone({ r1: 0.2, r2: 0.1, h: 0.3 }), material: 37 },
];

// Dragging the picture turns the camera, as far as the pointer is across it.
let turn = 0;

/** The camera orbits a point under the middle of the scene. */
const look = (time: number): Camera => {
  const target = [0.25, -0.75, -0.75];
  const angle = 3.2 + ORBIT_SPEED * time + turn;
  const offset = [4.5 * Math.cos(angle), 2.2, 4.5 * Math.sin(angle)];
  const eye = target.map((t, i) => t + offset[i]);
  const l = Math.hypot(...offset);
  const [fx, fy, fz] = offset.map((o) => -o / l);
  // side = normalize(cross(forward, up)), up = cross(side, forward).
  const s = Math.hypot(fx, fz);
  const [sx, sz] = [-fz / s, fx / s];
  return {
    eye: vec3(eye[0], eye[1], eye[2]),
    forward: vec3(fx, fy, fz),
    side: vec3(sx, 0, sz),
    up: vec3(-sz * fy, sz * fx - sx * fz, sx * fy),
  };
};

export const render = ({ time, mouse, width, height }: RenderContext) => {
  const h = Math.min(height, MAX_HEIGHT);
  const w = Math.round((h * width) / height);
  if (mouse.down) {
    // The pointer is in units of the scene: 1920 across.
    turn = (7 * mouse.x) / 1920;
  }
  const things = scene();
  const camera = look(time);
  return compute([w, h], () => <Primitives things={things} camera={camera} />);
};
