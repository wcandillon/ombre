// Forked from https://compute.toys/view/2327

import {
  abs,
  compute,
  cos,
  max,
  min,
  mix,
  mod,
  pow,
  sin,
  sqrt,
  vec2,
  vec3,
  vec4,
  type RenderContext,
  type Vec2,
} from "@wcandillon/retine";

// Ghosted O: a ring, blurred more and more towards the bottom of the picture,
// with its red and blue channels sliding sideways against the green one, and
// a film grain on top. A remaster of a Shadertoy by the same author.
//
// The blur is not a convolution: the ring is a band of a distance field, and
// a Gaussian blur of a band has a closed form, the difference of two error
// functions. One pass, three distances per pixel, no texture.

// --- Parameters (edit me) -----------------------------------------------------

// Lengths are in units of the scene, a picture 1080 high: the original's, for
// a picture 720 high, times 1.5.

/** How blurred the ring gets at the bottom of the picture. */
const SIGMA = 110.85;
/** How much film grain is added. */
const GRAIN = 0.026;
/** How far the ring is stretched downwards. */
const OFFSET = 40.143;

/** The radius of the ring. */
const RADIUS = 192;
/** Half its thickness. */
const THICKNESS = 0.25 * RADIUS;
/** 2 draws a circle; raise it for a squircle, towards a rounded square. */
const ROUNDNESS = 2;
/** The blur at the top of the picture, where the ring is sharpest. */
const SHARPEST = 6;
/** How far the red and blue channels slide. */
const GHOSTING = 12;

// --- The ring -----------------------------------------------------------------

/** The distance to a squircle of radius `r`. With `n` = 2, a circle. */
const squircle = (p: Vec2, r: number, n: number) => {
  "use gpu";
  const q = abs(p);
  const far = max(q.x, q.y);
  const near = min(q.x, q.y);
  const u = near / max(far, 0.001);
  return far * pow(1 + pow(u, n), 1 / n) - r;
};

/** The error function, to within 7e-4. */
const erf = (x: number) => {
  "use gpu";
  const x1 = x * (2 / sqrt(Math.PI));
  const x2 = x1 * x1;
  const x3 = x1 + (0.24295 + (0.03395 + 0.0104 * x2) * x2) * (x1 * x2);
  return x3 / sqrt(1 + x3 * x3);
};

/**
 * How much of a band between distances `e0` and `e1` covers a point at
 * distance `x`, once blurred by a Gaussian of width `sigma`.
 */
const blurredBand = (e0: number, e1: number, sigma: number, x: number) => {
  "use gpu";
  const v = 0.70710678 / sigma;
  return 0.5 * (erf((x - e0) * v) - erf((x - e1) * v));
};

/** The ring, blurred by `sigma`: 1 on it, 0 far from it. `scale` sizes it to the picture. */
const ring = (p: Vec2, sigma: number, scale: number) => {
  "use gpu";
  const thickness = THICKNESS * scale;
  // A shell: the points within `thickness` of the squircle.
  const shell = abs(squircle(p, RADIUS * scale, ROUNDNESS)) - thickness;
  return blurredBand(-2 * thickness, 0, sigma, shell);
};

// --- The picture --------------------------------------------------------------

/**
 * One pass: each pixel blurs the ring three times, once per channel. `scale`
 * turns units of the scene into pixels: the ring keeps its size at any
 * resolution.
 */
const image = (time: number, width: number, height: number, scale: number) =>
  compute([width, height], (pixel) => {
    "use gpu";
    const size = vec2(width, height);
    const offset = OFFSET * scale;
    const uv = pixel / size;
    // From the middle of the picture, nudged down by half the stretch.
    const p = pixel - 0.5 * size + vec2(0, 0.5 * offset);

    // The grain: a hash of the pixel, between 0 and 2.
    const noise = mod(2 * (pixel.x * sin(pixel.y) + pixel.y * sin(pixel.x)), 2);

    // How far red and blue slide: it wobbles with time, and along the picture.
    const t = sin(4 * time + sin(uv.x * 10.1451 + cos(time * 2.451 + uv.x * 4)));
    // The blur grows towards the bottom, and breathes.
    const breath = 0.5 + 0.5 * cos(time + 4 * sin(time));
    const sigma = mix(SHARPEST, SIGMA, uv.y * breath) * scale;

    const stretch = vec2(0, -uv.y * offset);
    const slide = vec2(t * GHOSTING * scale, 0);
    const red = ring(p + slide + stretch, sigma, scale);
    const green = ring(p + stretch, sigma, scale);
    const blue = ring(p - slide + stretch, sigma, scale);

    // Dark on white, with a sharp shoulder.
    let color = 1 - vec3(red, green, blue);
    color = color * color;
    color = color * color;
    color += (noise - 0.5) * GRAIN;
    return vec4(color, 1);
  });

// --- The CPU ------------------------------------------------------------------

export const render = ({ time, width, height, scale }: RenderContext) =>
  image(time, width, height, scale);
