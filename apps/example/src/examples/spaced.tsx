// Forked from https://compute.toys/view/2738
//
// Spaced, by saruga: a variation on their "Jitter Starfield". The original
// ran through a WGSL minifier; the names here are put back by hand.
//
// One pass. Each pixel flies down a tunnel of space cut in cubes, each holding
// a jittered sphere, and gathers the glow of every sphere it passes.

import {
  compute,
  cos,
  dot,
  exp,
  floor,
  fract,
  length,
  max,
  mix,
  normalize,
  pow,
  sin,
  step,
  vec2,
  vec3,
  vec4,
  type RenderContext,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

// --- Parameters (edit me): the sliders of the original ------------------------

/** How much there is to see: larger spheres, a narrower view, more glow. 0 to 1. */
const VIZ = 0.275;
/** How much space twists along the tunnel. 0 to 10. */
const TWIST = 0;

/** The side of a cube of space, and how fast the camera flies, in cubes a second. */
const CUBE = 8;
const SPEED = 8;

// --- Space --------------------------------------------------------------------

/** `v` turned by `a`, as WGSL's `v * mat2x2(cos, -sin, sin, cos)`. */
const rot = (v: Vec2, a: number) => {
  "use gpu";
  const c = cos(a);
  const s = sin(a);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
};

/** A color along `t`: a cosine palette. */
const palette = (t: number) => {
  "use gpu";
  return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.263, 0.416, 0.557)));
};

/** Three random numbers for a cube. */
const hash = (z: Vec3) => {
  "use gpu";
  let a = fract((z + vec3(12.34, 56.78, 90.12)) * vec3(0.1031, 0.103, 0.0973));
  a += dot(a, vec3(a.y, a.z, a.x) + 19.19);
  return fract(vec3(a.x + a.y, a.y + a.z, a.z + a.x) * vec3(a.z, a.x, a.y));
};

/** The distance to the sphere of the cube around `p`. */
const spheres = (p: Vec3, time: number) => {
  "use gpu";
  const twisted = vec3(rot(p.xy, p.z * 0.05 * sin(TWIST * 0.05)), p.z);
  const random = hash(floor(twisted / CUBE) + 1337);
  const local = fract(twisted / CUBE) - 0.5;
  // The spheres jitter in their cubes, four beats a second.
  const beat = sin(4 * time);
  const jitter = (beat * beat * beat * beat + 1) / 2;
  const center = (vec3(random.y, random.z, random.x) - 0.5) * mix(0.1, 0.3 + VIZ * 0.4, jitter);
  const radius = mix(0.05, 0.12, random.z) + VIZ * 0.15;
  return (length(local + center) - radius) * CUBE;
};

/** The sRGB encoding compute.toys applies to its screen. */
const srgb = (linear: Vec3) => {
  "use gpu";
  const c = max(linear, vec3(0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1 / 2.4)) - 0.055, step(vec3(0.0031308), c));
};

export const render = ({ time, width, height }: RenderContext) =>
  compute([width, height], (pixel) => {
    "use gpu";
    // From the bottom left, as in the original.
    const I = vec2(pixel.x + 0.5, height - pixel.y - 0.5);
    const f = rot((I * 2 - vec2(width, height)) / height, TWIST * 0.1);
    const eye = vec3(0, 0, -3 + time * SPEED);
    const ray = normalize(vec3(f * (0.6 - VIZ * 0.2), 1));
    let t = 0;
    let glow = vec3(0);
    for (let i = 0; i < 80; i++) {
      const p = eye + ray * t;
      const d = spheres(p, time);
      const tint = palette(p.z * 0.04 + time * 0.2);
      glow += tint * (0.008 + VIZ * 0.01) * exp(-d * 8);
      if (d < 0.001) {
        glow += tint * 2;
        break;
      }
      t += d * 0.7 * (1 - VIZ);
      if (t > 150) {
        break;
      }
    }
    glow = pow(glow / (glow + 1), vec3(1 / 2.2));
    // A vignette.
    glow *= 1 - length(f) * 0.5;
    return vec4(srgb(glow), 1);
  });
