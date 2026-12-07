import {
  atan2,
  clamp,
  compute,
  exp,
  length,
  mix,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
  type RenderContext,
  type Vec2,
} from "@wcandillon/retine";

// Iris: rétine is French for retina. An eye that follows the pointer.
//
// The gaze is computed on the CPU, from the pointer or, without one, from a
// slow wander. The GPU draws the eye in one pass: in polar coordinates around
// the pupil, fibers are waves along the angle, and the colors go from amber at
// the pupil to blue at the rim.

// --- Parameters (edit me) -----------------------------------------------------

const PUPIL = 0.3;
const IRIS = 0.86;
const AMBER = vec3(0.95, 0.55, 0.15);
const BLUE = vec3(0.1, 0.45, 0.8);
const RIM = vec3(0.02, 0.06, 0.12);
/** How far the pupil moves when it looks at a corner of the picture. */
const REACH = 0.14;

// --- The eye --------------------------------------------------------------------

/** Fibers: waves along the angle, that bend with the radius and drift with time. */
const fibers = (a: number, r: number, time: number) => {
  "use gpu";
  const bend = 3 * r + 0.4 * sin(time * 0.3);
  const fine = sin(a * 97 + 3 * sin(a * 13 + bend) + 6 * r);
  const mid = sin(a * 41 - 2 * sin(a * 7 - bend));
  const coarse = sin(a * 11 + sin(a * 3 + time * 0.1));
  // Crypts: darker pits, a few rings of them.
  const crypts = smoothstep(0.6, 1, sin(a * 23 + 4 * sin(a * 5)) * sin(r * 19 - 2));
  return 0.55 + 0.2 * fine + 0.2 * mid + 0.15 * coarse - 0.35 * crypts;
};

const dot2 = (v: Vec2) => {
  "use gpu";
  return v.x * v.x + v.y * v.y;
};

// The eye fills the height of the picture, whatever its width.
export const render = ({ time, mouse, width, height, scale }: RenderContext) => {
  // Where the eye looks, from -1 to 1 across the height: the pointer, from
  // the middle of the picture, or a slow wander.
  const middle = vec2(width / scale / 2, 540);
  const target =
    mouse.x !== 0 || mouse.y !== 0
      ? vec2((mouse.x - middle.x) / 540, (mouse.y - middle.y) / 540)
      : vec2(0.6 * Math.sin(time * 0.4), 0.4 * Math.sin(time * 0.53));
  const gaze: Vec2 = vec2(
    REACH * Math.max(-1, Math.min(1, target.x)),
    REACH * Math.max(-1, Math.min(1, target.y)),
  );
  // The pupil breathes, and closes when the pointer is pressed.
  const pupil =
    PUPIL * (1 + 0.08 * Math.sin(time * 0.9)) * (mouse.down ? 0.6 : 1);
  return compute([width, height], (pixel) => {
    "use gpu";
    const screen = vec2(width, height);
    const uv = (2 * pixel - screen) / screen.y;
    const q = uv - gaze;
    const r = length(q);
    const a = atan2(q.y, q.x);

    // From 0 at the pupil to 1 at the rim of the iris.
    const t = clamp((r - pupil) / (IRIS - pupil), 0, 1);
    const f = fibers(a, t, time);
    let color = mix(AMBER, BLUE, smoothstep(0.05, 0.55, t));
    color = color * (0.45 + 0.9 * f);
    // A brighter collarette around the pupil, a dark limbal ring at the rim.
    color = color + AMBER * 0.6 * exp(-60 * (t - 0.18) * (t - 0.18));
    color = mix(color, RIM, smoothstep(0.7, 1, t));

    // The pupil, with a soft edge, and the black around the iris.
    color = color * smoothstep(pupil, pupil + 0.02, r);
    color = color * (1 - smoothstep(IRIS, IRIS + 0.04, r));

    // A highlight on the cornea: it does not move with the gaze.
    const glint = uv - vec2(-0.32, -0.36);
    color = color + vec3(1, 1, 1) * exp(-dot2(glint) * 140) * 0.9;
    color = color + vec3(0.6, 0.7, 0.8) * exp(-dot2(uv - vec2(0.3, 0.34)) * 900) * 0.4;
    return vec4(color, 1);
  });
};
