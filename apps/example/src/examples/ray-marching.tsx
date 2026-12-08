// Forked from https://www.shadertoy.com/view/Xds3zN
//
// Raymarching - Primitives, by Inigo Quilez. A list of distance functions to
// simple primitives, every one exact but the ellipsoid's, raymarched with
// soft shadows, ambient occlusion and a filtered checkerboard. Press and drag
// to turn the camera. More: https://iquilezles.org/articles/distfunctions
//
// The original antialiases every pixel: it renders it four times, at four
// points of the pixel, and averages them. Most pixels do not need it: inside
// a shape the four colors are almost the same, and the floor filters its
// checkers by itself. So the picture takes two passes. The first renders each
// pixel once, and keeps what its ray hit. The second looks at the neighbors:
// where a pixel's ray hit another shape than one of theirs, or the same shape
// much farther or nearer, or across a crease where the color jumps, the pixel
// is on an edge, and only there does it render the three other points.
// Fewer than 1 pixel in 50 is on an edge, and the picture takes half the time.
// Three pictures show what the two passes see, before the final result: all
// four zoom in and out together. The two pictures of colors are magnified
// smoothly, as an image viewer does it, to compare their edges; the two others
// as squares, to see what the second pass does pixel by pixel.
//
// The MIT License
// Copyright © 2013 Inigo Quilez
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions: The above copyright
// notice and this permission notice shall be included in all copies or
// substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
// WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
// TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
// FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
// TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
// THE USE OR OTHER DEALINGS IN THE SOFTWARE.

import {
  abs,
  clamp,
  compute,
  cos,
  cross,
  dot,
  exp,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  pow,
  reflect,
  sign,
  sin,
  smoothstep,
  sqrt,
  vec2,
  vec3,
  vec4,
  type Grid,
  type RenderContext,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

// --- Parameters (edit me) -----------------------------------------------------

/**
 * Antialias every pixel, as the original does, instead of only the edges:
 * twice the time, for a picture you cannot tell apart.
 */
const EVERYWHERE = false;
/**
 * How much farther or nearer a neighbor's hit can be on the same shape, and
 * how different its color can be, before the pixel is on an edge.
 */
const DEPTH = 0.04;
const COLOR = 0.1;

// --- Distances ----------------------------------------------------------------

const dot2 = (v: Vec2) => {
  "use gpu";
  return dot(v, v);
};

const ndot = (a: Vec2, b: Vec2) => {
  "use gpu";
  return a.x * b.x - a.y * b.y;
};

/** `v.xzy`. */
const xzy = (v: Vec3) => {
  "use gpu";
  return vec3(v.x, v.z, v.y);
};

const sdSphere = (p: Vec3, s: number) => {
  "use gpu";
  return length(p) - s;
};

const sdBox = (p: Vec3, b: Vec3) => {
  "use gpu";
  const d = abs(p) - b;
  return min(max(d.x, max(d.y, d.z)), 0) + length(max(d, 0));
};

const sdBoxFrame = (pos: Vec3, b: Vec3, e: number) => {
  "use gpu";
  const p = abs(pos) - b;
  const q = abs(p + e) - e;
  return min(
    min(
      length(max(vec3(p.x, q.y, q.z), 0)) + min(max(p.x, max(q.y, q.z)), 0),
      length(max(vec3(q.x, p.y, q.z), 0)) + min(max(q.x, max(p.y, q.z)), 0),
    ),
    length(max(vec3(q.x, q.y, p.z), 0)) + min(max(q.x, max(q.y, p.z)), 0),
  );
};

/** Approximated. */
const sdEllipsoid = (p: Vec3, r: Vec3) => {
  "use gpu";
  const k0 = length(p / r);
  const k1 = length(p / (r * r));
  return (k0 * (k0 - 1)) / k1;
};

const sdTorus = (p: Vec3, t: Vec2) => {
  "use gpu";
  return length(vec2(length(p.xz) - t.x, p.y)) - t.y;
};

const sdCappedTorus = (pos: Vec3, sc: Vec2, ra: number, rb: number) => {
  "use gpu";
  const p = vec3(abs(pos.x), pos.y, pos.z);
  let k = length(p.xy);
  if (sc.y * p.x > sc.x * p.y) {
    k = dot(p.xy, sc);
  }
  return sqrt(dot(p, p) + ra * ra - 2 * ra * k) - rb;
};

const sdHexPrism = (pos: Vec3, h: Vec2) => {
  "use gpu";
  const k = vec3(-0.8660254, 0.5, 0.57735);
  const p = abs(pos);
  const kxy = vec2(k.x, k.y);
  const xy = p.xy - 2 * min(dot(kxy, p.xy), 0) * kxy;
  const d = vec2(
    length(xy - vec2(clamp(xy.x, -k.z * h.x, k.z * h.x), h.x)) * sign(xy.y - h.x),
    p.z - h.y,
  );
  return min(max(d.x, d.y), 0) + length(max(d, 0));
};

const sdOctogonPrism = (pos: Vec3, r: number, h: number) => {
  "use gpu";
  // sqrt(2+sqrt(2))/2, sqrt(2-sqrt(2))/2, sqrt(2)-1
  const k = vec3(-0.9238795325, 0.3826834323, 0.4142135623);
  // The reflections.
  const p = abs(pos);
  let xy = p.xy;
  const a = vec2(k.x, k.y);
  xy -= 2 * min(dot(a, xy), 0) * a;
  const b = vec2(-k.x, k.y);
  xy -= 2 * min(dot(b, xy), 0) * b;
  // A side of the polygon.
  xy -= vec2(clamp(xy.x, -k.z * r, k.z * r), r);
  const d = vec2(length(xy) * sign(xy.y), p.z - h);
  return min(max(d.x, d.y), 0) + length(max(d, 0));
};

const sdCapsule = (p: Vec3, a: Vec3, b: Vec3, r: number) => {
  "use gpu";
  const pa = p - a;
  const ba = b - a;
  const h = clamp(dot(pa, ba) / dot(ba, ba), 0, 1);
  return length(pa - ba * h) - r;
};

/** Vertical. */
const sdRoundCone = (p: Vec3, r1: number, r2: number, h: number) => {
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

/** From `a` to `b`. */
const sdRoundConeAB = (p: Vec3, a: Vec3, b: Vec3, r1: number, r2: number) => {
  "use gpu";
  // What depends only on the shape.
  const ba = b - a;
  const l2 = dot(ba, ba);
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  // What depends on the point.
  const pa = p - a;
  const y = dot(pa, ba);
  const z = y - l2;
  const x2v = pa * l2 - ba * y;
  const x2 = dot(x2v, x2v);
  const y2 = y * y * l2;
  const z2 = z * z * l2;
  // A single square root.
  const k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) {
    return sqrt(x2 + z2) * il2 - r2;
  }
  if (sign(y) * a2 * y2 < k) {
    return sqrt(x2 + y2) * il2 - r1;
  }
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
};

const sdTriPrism = (p: Vec3, h: Vec2) => {
  "use gpu";
  const k = sqrt(3);
  const hx = h.x * 0.5 * k;
  let xy = p.xy / hx;
  xy.x = abs(xy.x) - 1;
  xy.y = xy.y + 1 / k;
  if (xy.x + k * xy.y > 0) {
    xy = vec2(xy.x - k * xy.y, -k * xy.x - xy.y) / 2;
  }
  xy.x -= clamp(xy.x, -2, 0);
  const d1 = length(xy) * sign(-xy.y) * hx;
  const d2 = abs(p.z) - h.y;
  return length(max(vec2(d1, d2), 0)) + min(max(d1, d2), 0);
};

/** Vertical. */
const sdCylinder = (p: Vec3, h: Vec2) => {
  "use gpu";
  const d = abs(vec2(length(p.xz), p.y)) - h;
  return min(max(d.x, d.y), 0) + length(max(d, 0));
};

/** From `a` to `b`. */
const sdCylinderAB = (p: Vec3, a: Vec3, b: Vec3, r: number) => {
  "use gpu";
  const pa = p - a;
  const ba = b - a;
  const baba = dot(ba, ba);
  const paba = dot(pa, ba);
  const x = length(pa * baba - ba * paba) - r * baba;
  const y = abs(paba - baba * 0.5) - baba * 0.5;
  const x2 = x * x;
  const y2 = y * y * baba;
  let d = -min(x2, y2);
  if (max(x, y) >= 0) {
    d = (x > 0 ? x2 : 0) + (y > 0 ? y2 : 0);
  }
  return (sign(d) * sqrt(abs(d))) / baba;
};

/** Vertical. */
const sdCone = (p: Vec3, c: Vec2, h: number) => {
  "use gpu";
  const q = (h * vec2(c.x, -c.y)) / c.y;
  const w = vec2(length(p.xz), p.y);
  const a = w - q * clamp(dot(w, q) / dot(q, q), 0, 1);
  const b = w - q * vec2(clamp(w.x / q.x, 0, 1), 1);
  const k = sign(q.y);
  const d = min(dot(a, a), dot(b, b));
  const s = max(k * (w.x * q.y - w.y * q.x), k * (w.y - q.y));
  return sqrt(d) * sign(s);
};

/** Vertical. */
const sdCappedCone = (p: Vec3, h: number, r1: number, r2: number) => {
  "use gpu";
  const q = vec2(length(p.xz), p.y);
  const k1 = vec2(r2, h);
  const k2 = vec2(r2 - r1, 2 * h);
  const ca = vec2(q.x - min(q.x, q.y < 0 ? r1 : r2), abs(q.y) - h);
  const cb = q - k1 + k2 * clamp(dot(k1 - q, k2) / dot2(k2), 0, 1);
  const s = cb.x < 0 && ca.y < 0 ? -1 : 1;
  return s * sqrt(min(dot2(ca), dot2(cb)));
};

/** From `a` to `b`. */
const sdCappedConeAB = (p: Vec3, a: Vec3, b: Vec3, ra: number, rb: number) => {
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

/** `c` is the sine and cosine of the angle of the cone. */
const sdSolidAngle = (pos: Vec3, c: Vec2, ra: number) => {
  "use gpu";
  const p = vec2(length(pos.xz), pos.y);
  const l = length(p) - ra;
  const m = length(p - c * clamp(dot(p, c), 0, ra));
  return max(l, m * sign(c.y * p.x - c.x * p.y));
};

const sdOctahedron = (pos: Vec3, s: number) => {
  "use gpu";
  const p = abs(pos);
  const m = p.x + p.y + p.z - s;
  let q = p;
  if (3 * p.x < m) {
    q = p;
  } else if (3 * p.y < m) {
    q = vec3(p.y, p.z, p.x);
  } else if (3 * p.z < m) {
    q = vec3(p.z, p.x, p.y);
  } else {
    return m * 0.57735027;
  }
  const k = clamp(0.5 * (q.z - q.y + s), 0, s);
  return length(vec3(q.x, q.y - s + k, q.z - k));
};

const sdPyramid = (pos: Vec3, h: number) => {
  "use gpu";
  const m2 = h * h + 0.25;
  // The symmetries.
  let xz = abs(pos.xz);
  if (xz.y > xz.x) {
    xz = xz.yx;
  }
  xz -= 0.5;
  const p = vec3(xz.x, pos.y, xz.y);
  // Into the plane of a face.
  const q = vec3(p.z, h * p.y - 0.5 * p.x, h * p.x + 0.5 * p.y);
  const s = max(-q.x, 0);
  const t = clamp((q.y - 0.5 * p.z) / (m2 + 0.25), 0, 1);
  const a = m2 * (q.x + s) * (q.x + s) + q.y * q.y;
  const b = m2 * (q.x + 0.5 * t) * (q.x + 0.5 * t) + (q.y - m2 * t) * (q.y - m2 * t);
  const d2 = min(q.y, -q.x * m2 - q.y * 0.5) > 0 ? 0 : min(a, b);
  // Back to 3D, and the sign.
  return sqrt((d2 + q.z * q.z) / m2) * sign(max(q.z, -p.y));
};

/** `la` and `lb` are the semi axes, `h` the height, `ra` the corner. */
const sdRhombus = (pos: Vec3, la: number, lb: number, h: number, ra: number) => {
  "use gpu";
  const p = abs(pos);
  const b = vec2(la, lb);
  const f = clamp(ndot(b, b - 2 * p.xz) / dot(b, b), -1, 1);
  const q = vec2(
    length(p.xz - 0.5 * b * vec2(1 - f, 1 + f)) * sign(p.x * b.y + p.z * b.x - b.x * b.y) - ra,
    p.y - h,
  );
  return min(max(q.x, q.y), 0) + length(max(q, 0));
};

const sdHorseshoe = (pos: Vec3, c: Vec2, r: number, le: number, w: Vec2) => {
  "use gpu";
  const px = abs(pos.x);
  const l = length(vec2(px, pos.y));
  // mat2(-c.x, c.y, c.y, c.x) * p.xy
  let xy = vec2(-c.x * px + c.y * pos.y, c.y * px + c.x * pos.y);
  xy = vec2(xy.y > 0 || xy.x > 0 ? xy.x : l * sign(-c.x), xy.x > 0 ? xy.y : l);
  xy = vec2(xy.x, abs(xy.y - r)) - vec2(le, 0);
  const q = vec2(length(max(xy, 0)) + min(0, max(xy.x, xy.y)), pos.z);
  const d = abs(q) - w;
  return min(max(d.x, d.y), 0) + length(max(d, 0));
};

// --- The scene ----------------------------------------------------------------

/** The nearer of two hits: a distance, and a material. */
const opU = (d1: Vec2, d2: Vec2) => {
  "use gpu";
  return d1.x < d2.x ? d1 : d2;
};

/** The distance to the scene, and the material of what is nearest. */
const map = (pos: Vec3) => {
  "use gpu";
  let res = vec2(pos.y, 0);

  // A bounding box around each row of shapes.
  if (sdBox(pos - vec3(-2, 0.3, 0.25), vec3(0.3, 0.3, 1)) < res.x) {
    res = opU(res, vec2(sdSphere(pos - vec3(-2, 0.25, 0), 0.25), 26.9));
    res = opU(res, vec2(sdRhombus(xzy(pos - vec3(-2, 0.25, 1)), 0.15, 0.25, 0.04, 0.08), 17));
  }

  if (sdBox(pos - vec3(0, 0.3, -1), vec3(0.35, 0.3, 2.5)) < res.x) {
    res = opU(res, vec2(sdCappedTorus((pos - vec3(0, 0.3, 1)) * vec3(1, -1, 1), vec2(0.866025, -0.5), 0.25, 0.05), 25));
    res = opU(res, vec2(sdBoxFrame(pos - vec3(0, 0.25, 0), vec3(0.3, 0.25, 0.2), 0.025), 16.9));
    res = opU(res, vec2(sdCone(pos - vec3(0, 0.45, -1), vec2(0.6, 0.8), 0.45), 55));
    res = opU(res, vec2(sdCappedCone(pos - vec3(0, 0.25, -2), 0.25, 0.25, 0.1), 13.67));
    res = opU(res, vec2(sdSolidAngle(pos - vec3(0, 0, -3), vec2(3, 4) / 5, 0.4), 49.13));
  }

  if (sdBox(pos - vec3(1, 0.3, -1), vec3(0.35, 0.3, 2.5)) < res.x) {
    res = opU(res, vec2(sdTorus(xzy(pos - vec3(1, 0.3, 1)), vec2(0.25, 0.05)), 7.1));
    res = opU(res, vec2(sdBox(pos - vec3(1, 0.25, 0), vec3(0.3, 0.25, 0.1)), 3));
    res = opU(res, vec2(sdCapsule(pos - vec3(1, 0, -1), vec3(-0.1, 0.1, -0.1), vec3(0.2, 0.4, 0.2), 0.1), 31.9));
    res = opU(res, vec2(sdCylinder(pos - vec3(1, 0.25, -2), vec2(0.15, 0.25)), 8));
    res = opU(res, vec2(sdHexPrism(pos - vec3(1, 0.2, -3), vec2(0.2, 0.05)), 18.4));
  }

  if (sdBox(pos - vec3(-1, 0.35, -1), vec3(0.35, 0.35, 2.5)) < res.x) {
    res = opU(res, vec2(sdPyramid(pos - vec3(-1, -0.6, -3), 1), 13.56));
    res = opU(res, vec2(sdOctahedron(pos - vec3(-1, 0.15, -2), 0.35), 23.56));
    res = opU(res, vec2(sdTriPrism(pos - vec3(-1, 0.15, -1), vec2(0.3, 0.05)), 43.5));
    res = opU(res, vec2(sdEllipsoid(pos - vec3(-1, 0.25, 0), vec3(0.2, 0.25, 0.05)), 43.17));
    res = opU(res, vec2(sdHorseshoe(pos - vec3(-1, 0.25, 1), vec2(cos(1.3), sin(1.3)), 0.2, 0.3, vec2(0.03, 0.08)), 11.5));
  }

  if (sdBox(pos - vec3(2, 0.3, -1), vec3(0.35, 0.3, 2.5)) < res.x) {
    res = opU(res, vec2(sdOctogonPrism(pos - vec3(2, 0.2, -3), 0.2, 0.05), 51.8));
    res = opU(res, vec2(sdCylinderAB(pos - vec3(2, 0.14, -2), vec3(0.1, -0.1, 0), vec3(-0.2, 0.35, 0.1), 0.08), 31.2));
    res = opU(res, vec2(sdCappedConeAB(pos - vec3(2, 0.09, -1), vec3(0.1, 0, 0), vec3(-0.2, 0.4, 0.1), 0.15, 0.05), 46.1));
    res = opU(res, vec2(sdRoundConeAB(pos - vec3(2, 0.15, 0), vec3(0.1, 0, 0), vec3(-0.1, 0.35, 0.1), 0.15, 0.05), 51.7));
    res = opU(res, vec2(sdRoundCone(pos - vec3(2, 0.2, 1), 0.2, 0.1, 0.3), 37));
  }

  return res;
};

// --- The rays -----------------------------------------------------------------

/** Where a ray enters and leaves a box: https://iquilezles.org/articles/boxfunctions */
const iBox = (ro: Vec3, rd: Vec3, rad: Vec3) => {
  "use gpu";
  const m = 1 / rd;
  const n = m * ro;
  const k = abs(m) * rad;
  const t1 = n * -1 - k;
  const t2 = n * -1 + k;
  return vec2(max(max(t1.x, t1.y), t1.z), min(min(t2.x, t2.y), t2.z));
};

/** What the ray hits: how far, and its material, 1 for the floor, -1 for none. */
const raycast = (ro: Vec3, rd: Vec3) => {
  "use gpu";
  let res = vec2(-1, -1);
  let tmin = 1;
  let tmax = 20;

  // The floor, traced.
  const tp1 = (0 - ro.y) / rd.y;
  if (tp1 > 0) {
    tmax = min(tmax, tp1);
    res = vec2(tp1, 1);
  }

  // The shapes, marched, in the box that holds them.
  const tb = iBox(ro - vec3(0, 0.4, -0.5), rd, vec3(2.5, 0.41, 3));
  if (tb.x < tb.y && tb.y > 0 && tb.x < tmax) {
    tmin = max(tb.x, tmin);
    tmax = min(tb.y, tmax);
    let t = tmin;
    for (let i = 0; i < 70; i++) {
      if (t >= tmax) {
        break;
      }
      const h = map(ro + rd * t);
      if (abs(h.x) < 0.0001 * t) {
        res = vec2(t, h.y);
        break;
      }
      t += h.x;
    }
  }
  return res;
};

/** https://iquilezles.org/articles/rmshadows */
const calcSoftshadow = (ro: Vec3, rd: Vec3, mint: number, maxt: number) => {
  "use gpu";
  // The bounding volume.
  let tmax = maxt;
  const tp = (0.8 - ro.y) / rd.y;
  if (tp > 0) {
    tmax = min(tmax, tp);
  }
  let res = 1;
  let t = mint;
  for (let i = 0; i < 24; i++) {
    const h = map(ro + rd * t).x;
    const s = clamp((8 * h) / t, 0, 1);
    res = min(res, s);
    t += clamp(h, 0.01, 0.2);
    if (res < 0.004 || t > tmax) {
      break;
    }
  }
  res = clamp(res, 0, 1);
  return res * res * (3 - 2 * res);
};

/** https://iquilezles.org/articles/normalsSDF */
const calcNormal = (pos: Vec3) => {
  "use gpu";
  // The four corners of a tetrahedron, in a loop, so that map() is not
  // written out four times.
  let n = vec3(0);
  for (let i = 0; i < 4; i++) {
    const e = 0.5773 * (2 * vec3(mod(floor((i + 3) / 2), 2), mod(floor(i / 2), 2), mod(i, 2)) - 1);
    n += e * map(pos + 0.0005 * e).x;
  }
  return normalize(n);
};

/** https://iquilezles.org/articles/nvscene2008/rwwtt.pdf */
const calcAO = (pos: Vec3, nor: Vec3) => {
  "use gpu";
  let occ = 0;
  let sca = 1;
  for (let i = 0; i < 5; i++) {
    const h = 0.01 + (0.12 * i) / 4;
    const d = map(pos + h * nor).x;
    occ += (h - d) * sca;
    sca *= 0.95;
    if (occ > 0.35) {
      break;
    }
  }
  return clamp(1 - 3 * occ, 0, 1) * (0.5 + 0.5 * nor.y);
};

/** https://iquilezles.org/articles/checkerfiltering */
const checkersGradBox = (p: Vec2, dpdx: Vec2, dpdy: Vec2) => {
  "use gpu";
  // The filter kernel.
  const w = abs(dpdx) + abs(dpdy) + 0.001;
  // Its integral, a box filter.
  const i = (2 * (abs(fract((p - 0.5 * w) * 0.5) - 0.5) - abs(fract((p + 0.5 * w) * 0.5) - 0.5))) / w;
  // The xor pattern.
  return 0.5 - 0.5 * i.x * i.y;
};

/** The color of a ray that hit `res`: `rdx` and `rdy` are its neighbors, one pixel away. */
const shade = (ro: Vec3, rd: Vec3, rdx: Vec3, rdy: Vec3, res: Vec2) => {
  "use gpu";
  // The background.
  let col = vec3(0.7, 0.7, 0.9) - max(rd.y, 0) * 0.3;
  const t = res.x;
  const m = res.y;
  if (m > -0.5) {
    const pos = ro + t * rd;
    let nor = vec3(0, 1, 0);
    if (m >= 1.5) {
      nor = calcNormal(pos);
    }
    const ref = reflect(rd, nor);

    // The material.
    col = 0.2 + 0.2 * sin(m * 2 + vec3(0, 1, 2));
    let ks = 1;
    if (m < 1.5) {
      // The footprint of the pixel, on the floor.
      const dpdx = ro.y * (rd / rd.y - rdx / rdx.y);
      const dpdy = ro.y * (rd / rd.y - rdy / rdy.y);
      const f = checkersGradBox(3 * pos.xz, 3 * dpdx.xz, 3 * dpdy.xz);
      col = 0.15 + f * vec3(0.05);
      ks = 0.4;
    }

    // The lighting.
    const occ = calcAO(pos, nor);
    let lin = vec3(0);

    // The sun.
    const lig = normalize(vec3(-0.5, 0.4, -0.6));
    const hal = normalize(lig - rd);
    let dif = clamp(dot(nor, lig), 0, 1);
    dif *= calcSoftshadow(pos, lig, 0.02, 2.5);
    let spe = pow(clamp(dot(nor, hal), 0, 1), 16);
    spe *= dif;
    spe *= 0.04 + 0.96 * pow(clamp(1 - dot(hal, lig), 0, 1), 5);
    lin += col * 2.2 * dif * vec3(1.3, 1, 0.7);
    lin += 5 * spe * vec3(1.3, 1, 0.7) * ks;

    // The sky.
    let skyDif = sqrt(clamp(0.5 + 0.5 * nor.y, 0, 1));
    skyDif *= occ;
    let skySpe = smoothstep(-0.2, 0.2, ref.y);
    skySpe *= skyDif;
    skySpe *= 0.04 + 0.96 * pow(clamp(1 + dot(nor, rd), 0, 1), 5);
    skySpe *= calcSoftshadow(pos, ref, 0.02, 2.5);
    lin += col * 0.6 * skyDif * vec3(0.4, 0.6, 1.15);
    lin += 2 * skySpe * vec3(0.4, 0.6, 1.3) * ks;

    // The back light.
    const backDif = clamp(dot(nor, normalize(vec3(0.5, 0, 0.6))), 0, 1) * clamp(1 - pos.y, 0, 1) * occ;
    lin += col * 0.55 * backDif * vec3(0.25);

    // Light through the surface.
    const sss = pow(clamp(1 + dot(nor, rd), 0, 1), 2) * occ;
    lin += col * 0.25 * sss;

    col = lin;
    col = mix(col, vec3(0.7, 0.7, 0.9), 1 - exp(-0.0001 * t * t * t));
  }
  return clamp(col, 0, 1);
};

// --- The camera ---------------------------------------------------------------

/** Where the camera is, and its axes: right, up and forward. */
interface Camera {
  ro: Vec3;
  cu: Vec3;
  cv: Vec3;
  cw: Vec3;
}

/** The focal length. */
const FOCAL = 2.5;

/** The ray through `frag`, in pixels from the bottom left. */
const rayAt = (camera: Camera, frag: Vec2, size: Vec2) => {
  "use gpu";
  const p = (2 * frag - size) / min(size.x, size.y);
  return normalize(camera.cu * p.x + camera.cv * p.y + camera.cw * FOCAL);
};

/** What a sample of a pixel sees: its color, and what its ray hit. */
interface Sample {
  color: Vec3;
  hit: Vec2;
}

/**
 * The pixel `cell`, rendered at `offset` from its center, in pixels. The
 * color is gamma-encoded, as the original does it for each sample.
 */
const sample = (camera: Camera, cell: Vec2, offset: Vec2, size: Vec2): Sample => {
  "use gpu";
  // In pixels from the bottom left, as Shadertoy counts them.
  const frag = vec2(cell.x + 0.5, size.y - cell.y - 0.5);
  const rd = rayAt(camera, frag + offset, size);
  // The neighbors of the ray, for the floor's filter.
  const rdx = rayAt(camera, frag + vec2(1, 0), size);
  const rdy = rayAt(camera, frag + vec2(0, 1), size);
  const hit = raycast(camera.ro, rd);
  const color = pow(shade(camera.ro, rd, rdx, rdy, hit), vec3(0.4545));
  return { color, hit };
};

/** The three other points of the original's four: (-0.5, -0.5) to (0, 0). */
const others = (camera: Camera, cell: Vec2, size: Vec2) => {
  "use gpu";
  return (
    sample(camera, cell, vec2(-0.5, -0.5), size).color +
    sample(camera, cell, vec2(-0.5, 0), size).color +
    sample(camera, cell, vec2(0, -0.5), size).color
  );
};

// --- The passes ---------------------------------------------------------------

/** Every pixel, once, at its center. */
const first = (camera: Camera, width: number, height: number) =>
  compute([width, height], (cell) => {
    "use gpu";
    return sample(camera, cell, vec2(0), vec2(width, height));
  });

/** The material of a hit: the floor is 0 where it is marched, 1 where it is traced. */
const materialOf = (hit: Vec2) => {
  "use gpu";
  return hit.y > -0.5 && hit.y < 1.5 ? 1 : hit.y;
};

/**
 * Whether two neighbors are on either side of an edge: their rays hit two
 * shapes, or the same shape far apart, or across a crease, where the color
 * changes at once. The floor filters its checkers itself: it has no crease.
 */
const apart = (a: Sample, b: Sample) => {
  "use gpu";
  const color = b.color - a.color;
  return (
    abs(materialOf(a.hit) - materialOf(b.hit)) > 0.01 ||
    (a.hit.y > 1.5 &&
      (abs(a.hit.x - b.hit.x) > DEPTH * a.hit.x || max(abs(color.x), max(abs(color.y), abs(color.z))) > COLOR))
  );
};

/** Whether the pixel `cell` is on an edge: apart from one of its four neighbors. */
const onEdge = (samples: Grid<Sample>, cell: Vec2) => {
  "use gpu";
  const s = samples.at(cell);
  return (
    apart(s, samples.at(cell + vec2(1, 0))) ||
    apart(s, samples.at(cell - vec2(1, 0))) ||
    apart(s, samples.at(cell + vec2(0, 1))) ||
    apart(s, samples.at(cell - vec2(0, 1)))
  );
};

/** The pixels on an edge take the three other samples; the others keep theirs. */
const edges = (samples: Grid<Sample>, camera: Camera, width: number, height: number) =>
  compute([width, height], (cell) => {
    "use gpu";
    let color = samples.at(cell).color;
    if (onEdge(samples, cell)) {
      color = (color + others(camera, cell, vec2(width, height))) / 4;
    }
    return vec4(color, 1);
  });

/** Every pixel, four times, as the original does. */
const everywhere = (camera: Camera, width: number, height: number) =>
  compute([width, height], (cell) => {
    "use gpu";
    const size = vec2(width, height);
    const color = sample(camera, cell, vec2(0), size).color + others(camera, cell, size);
    return vec4(color / 4, 1);
  });

// --- What the passes see ------------------------------------------------------
//
// Not needed for the picture: cheap passes that show what the two passes
// worked with, each in a picture of its own. All four pictures zoom in on the
// middle together, and back out.

/** How many times the pictures are magnified, at most, and how long a zoom in and out takes, in seconds. */
const ZOOM = 4;
const ZOOM_PERIOD = 8;

/** The first pass's colors: one sample a pixel, its edges jagged. */
const once = (samples: Grid<Sample>, width: number, height: number) =>
  compute([width, height], (cell) => {
    "use gpu";
    return vec4(samples.at(cell).color, 1);
  });

/**
 * What the first pass's rays hit: each shape in the hue of its material, the
 * floor gray, darker the farther. Where two colors meet, the second pass sees
 * an edge.
 */
const hits = (samples: Grid<Sample>, width: number, height: number) =>
  compute([width, height], (cell) => {
    "use gpu";
    const hit = samples.at(cell).hit;
    const m = materialOf(hit);
    let color = vec3(0);
    if (m > 1.5) {
      color = 0.5 + 0.5 * sin(m * 2 + vec3(0, 1, 2));
    } else if (m > 0.5) {
      color = vec3(0.45);
    }
    return vec4(color * clamp(1.6 - hit.x / 8, 0.15, 1), 1);
  });

/** The pixels the second pass samples three more times, over the picture, dimmed. */
const refined = (samples: Grid<Sample>, width: number, height: number) =>
  compute([width, height], (cell) => {
    "use gpu";
    let color = samples.at(cell).color * 0.3;
    if (onEdge(samples, cell)) {
      color = vec3(1, 0.85, 0.3);
    }
    return vec4(color, 1);
  });

/**
 * A picture, magnified `zoom` times around its middle. From a pixel to the
 * next, the color changes over `blend` of the way: all of it, 1, and the
 * picture is smooth, the way an image viewer magnifies it; one cell of the
 * screen, `1 / zoom`, and each pixel is a square, even when `zoom` is not a
 * whole number.
 */
const magnify = (picture: Grid<Vec4>, zoom: number, blend: number, width: number, height: number) =>
  compute([width, height], (cell) => {
    "use gpu";
    const middle = vec2(width, height) / 2;
    // Where the center of the cell is in the picture, from the center of its first pixel.
    const position = middle + (cell + 0.5 - middle) / zoom - 0.5;
    const pixel = floor(position);
    const f = clamp((position - pixel - 0.5) / blend + 0.5, 0, 1);
    const above = mix(picture.at(pixel), picture.at(pixel + vec2(1, 0)), f.x);
    const below = mix(picture.at(pixel + vec2(0, 1)), picture.at(pixel + vec2(1, 1)), f.x);
    return mix(above, below, f.y);
  });

// --- The CPU ------------------------------------------------------------------

/** Where the pointer was last pressed, from 0 to 1 across the picture. */
let pressed = 0;

export const render = ({ time, mouse, width, height, scale }: RenderContext) => {
  if (mouse.down) {
    pressed = (mouse.x * scale) / width;
  }
  const t = 32 + time * 1.5;
  const ta = vec3(0.25, -0.75, -0.75);
  const angle = 0.1 * t + 7 * pressed;
  const ro = vec3(ta.x + 4.5 * Math.cos(angle), ta.y + 2.2, ta.z + 4.5 * Math.sin(angle));
  // The camera looks at `ta`, level.
  const cw = normalize(vec3(ta.x - ro.x, ta.y - ro.y, ta.z - ro.z));
  const cu = normalize(cross(cw, vec3(0, 1, 0)));
  const cv = cross(cu, cw);
  const camera = { ro, cu, cv, cw };
  if (EVERYWHERE) {
    return everywhere(camera, width, height);
  }
  const samples = first(camera, width, height);
  // From 1 to ZOOM and back, resting a moment at each end.
  const wave = 0.5 - 0.5 * Math.cos((2 * Math.PI * time) / ZOOM_PERIOD);
  const rest = Math.min(Math.max(1.5 * wave - 0.25, 0), 1);
  const zoom = 1 + (ZOOM - 1) * rest * rest * (3 - 2 * rest);
  // Colors are magnified smoothly: copied as squares, every edge would be a
  // staircase again, antialiased or not, and the two could not be compared.
  const smooth = 1;
  // What each pixel hit, and whether it is on an edge, has nothing in between.
  const squares = 1 / zoom;
  return {
    "Pass 1: one sample a pixel, with jagged edges": magnify(once(samples, width, height), zoom, smooth, width, height),
    "Pass 1: what each ray hit, and how far": magnify(hits(samples, width, height), zoom, squares, width, height),
    "Pass 2: the edges, sampled three more times": magnify(refined(samples, width, height), zoom, squares, width, height),
    "Final result": magnify(edges(samples, camera, width, height), zoom, smooth, width, height),
  };
};
