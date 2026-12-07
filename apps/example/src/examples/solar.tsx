// Forked from https://compute.toys/view/2152

import {
  compute,
  dot,
  exp,
  length,
  max,
  mod,
  sin,
  vec2,
  vec3,
  vec4,
  type RenderContext,
  type Vec3,
} from "@wcandillon/retine";

// Solar: a sun rising from a corner of the picture, over a grain that ripples.
// A fork, by alph13, of a tweet-sized shader by XorDev.
//
// The picture is a glow divided by a pattern, squashed into 0..1 by tanh. The
// glow is a color over the distance to the rim of the sun: bright near the
// rim, and falling ten times faster inside than outside. The pattern is the
// exponential of a grain, one value per pixel that shifts with time, plus a
// slow wave that runs up and down the picture.

// --- Parameters (edit me) -----------------------------------------------------

/**
 * The center of the sun, where the picture goes from -1 to 1 in height (y
 * points down): at 16:9, the top right corner is (16 / 9, -1).
 */
const CENTER = vec2(16 / 9, -1);
const RADIUS = 1.8;
/** The color of the glow, before tanh: its ratios are the hue, its size how far it reaches. */
const COLOR = vec3(1, 0.4, 0.2);
/** How much faster the glow falls inside the sun than outside. */
const INSIDE = 10;
/** Time is divided by this in the wave: the smaller, the faster it runs. */
const WAVE = 0.6;

// --- The picture --------------------------------------------------------------

/** The hyperbolic tangent, written with exp: it is not a built-in of the language. */
const tanh = (x: Vec3) => {
  "use gpu";
  return 1 - 2 / (exp(2 * x) + 1);
};

export const render = ({ time, width, height }: RenderContext) =>
  compute([width, height], (pixel) => {
    "use gpu";
    const screen = vec2(width, height);
    const uv = (2 * pixel - screen) / screen.y;

    // The signed distance to the rim: positive inside the sun.
    const sdf = RADIUS - length(uv - CENTER);
    const glow = COLOR / max(sdf, -sdf * INSIDE);

    // A grain: a value in 0..2 that jumps from one pixel to the next, and that
    // every pixel cycles through as time goes by.
    const grain = mod(
      dot(vec4(pixel.x, pixel.y, pixel.x, pixel.y), sin(vec4(pixel.y, pixel.x, pixel.y, pixel.x))) + time,
      2,
    );
    const wave = sin(time + sin(time / WAVE + uv.y));
    const pattern = exp(grain + wave);

    // The original turns this into linear light for its screen, which then
    // encodes it again: the playground shows a color as it is, so it is kept.
    return vec4(tanh(glow / pattern), 1);
  });
