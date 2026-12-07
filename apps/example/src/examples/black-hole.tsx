// Forked from https://compute.toys/view/2386

import {
  abs,
  atan2,
  clamp,
  compute,
  cross,
  distance,
  dot,
  exp,
  floor,
  fract,
  length,
  max,
  mod,
  normalize,
  pow,
  sign,
  sin,
  cos,
  sqrt,
  vec2,
  vec3,
  vec4,
  type Grid,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

// A disk of particles around a spinning black hole. Each particle follows a
// geodesic of the Kerr metric, integrated with Hamilton's equations. Rather
// than tracing rays from the camera, every particle is moved to where the
// camera sees it: a fit of how light bends around the hole gives two images of
// it, the direct one and the one whose light went around the hole.
//
// The original draws every particle as a cloud of random points (a bokeh of a
// random size), adds them into the picture with atomics, and blends the noisy
// frames together. Here a pass cannot write anywhere but in its own cell, so
// the cloud is drawn as what it averages to: a splat, the shadow of a ball on
// the picture, stretched the way the lens stretches it there. A first pass
// computes the splats, one per particle and per image; then each pixel adds
// the ones that cover it. The original rounds each of its points down to
// 1/256, so that slow, dim particles add nothing: the splats keep that too.
// The frames are still blended, which leaves trails behind the particles.
//
// The original has 251 × 251 particles; here there are 96 × 96, each one as
// bright as the ones it stands for. Six passes per frame.

// --- Parameters (edit me) -----------------------------------------------------

/** The camera stands at 50 × RADIUS + 0.5 from the hole. */
const RADIUS = 0.371;
/** The time step of the integration. */
const TIME_STEP = 0.007;
/** How many points each particle is drawn as, a fraction of 128. */
const SAMPLES = 0.653;
/** 1: the frames are blended together, 0: each frame is drawn on its own. */
const ANIMATED_NOISE = 1;
/** How much of the frames before is kept. */
const ACCUMULATION = 0.87;
const EXPOSURE = 2.421;
/** The bokeh of a particle: its size is a random number to this power. */
const BLUR_EXPONENT_1 = 0.473;
const BLUR_RADIUS = 0.422;
/** How the points of a bokeh spread: their distance to its center, a random number to this power. */
const BLUR_EXPONENT_2 = 0.411;
/** The spin of the black hole. */
const KERR_A = 0.876;
/** Its charge. */
const KERR_Q = 0;
/** The speed of a particle when it is spawned: 0.5 is none. */
const INIT_SPEED = 0.639;
/** The thickness of the disk particles are spawned in, as a fraction of its radius. */
const INIT_THICK = 0.22;
/** Integration steps per frame, a fraction of 16. */
const STEPS = 0.387;

// --- The particles ------------------------------------------------------------

const SIDE = 256;
/** The original has 251 × 251 particles: each one here stands for this many. */
const STANDS_FOR = (251 * 251) / (SIDE * SIDE);
const MAX_SAMPLES = 128;
const FOV = 1.6;
const KERR_M = 1;
/** The radius particles are spawned within, and leave the disk at. */
const DISK = 30;
/** The radius below which a particle falls in, and is spawned again. */
const HORIZON = 0.9;

/**
 * Four random numbers between 0 and 1, from four numbers. The original hashes
 * integers; a pass has none, so this one hashes floats.
 */
const random = (seed: Vec4) => {
  "use gpu";
  let p = fract(seed * vec4(0.1031, 0.103, 0.0973, 0.1099));
  p += dot(p, vec4(p.w, p.z, p.x, p.y) + 33.33);
  return fract(
    (vec4(p.x, p.x, p.y, p.z) + vec4(p.y, p.z, p.z, p.w)) *
      vec4(p.z, p.y, p.w, p.x),
  );
};

const spatial = (v: Vec4) => {
  "use gpu";
  return vec3(v.y, v.z, v.w);
};

/** The square of the radius of a point, in Kerr-Schild coordinates. */
const radius2 = (p: Vec3) => {
  "use gpu";
  const rho = dot(p, p) - KERR_A * KERR_A;
  const z = 2 * KERR_A * p.z;
  return 0.5 * (rho + sqrt(rho * rho + z * z));
};

/** The metric is flat, plus f l⊗l with l = (1, k): returns k and f. */
const kerr = (p: Vec3) => {
  "use gpu";
  const r2 = radius2(p);
  const r = sqrt(r2);
  const inverse = 1 / (r2 + KERR_A * KERR_A + 1e-3);
  const k = vec3(
    (r * p.x - KERR_A * p.y) * inverse,
    (r * p.y + KERR_A * p.x) * inverse,
    p.z / (r + 1e-4),
  );
  const az = KERR_A * p.z;
  const f =
    (r2 * (2 * KERR_M * r - KERR_Q * KERR_Q)) / (r2 * r2 + az * az + 1e-3);
  return vec4(k, f);
};

/** The Lagrangian: a velocity `qt` at `q`, squared with the metric. */
const lagrangian = (qt: Vec4, q: Vec4) => {
  "use gpu";
  const kf = kerr(spatial(q));
  const l = qt.x + dot(kf.xyz, spatial(qt));
  return -qt.x * qt.x + dot(spatial(qt), spatial(qt)) + kf.w * l * l;
};

/** The Hamiltonian: a momentum `p` at `q`, squared with the inverse metric. */
const hamiltonian = (p: Vec4, q: Vec4) => {
  "use gpu";
  const kf = kerr(spatial(q));
  const k = kf.xyz;
  const l = -p.x + dot(k, spatial(p));
  return -p.x * p.x + dot(spatial(p), spatial(p)) - (kf.w / dot(k, k)) * l * l;
};

/** The velocity of a momentum: the inverse metric times it. */
const raise = (p: Vec4, q: Vec4) => {
  "use gpu";
  const kf = kerr(spatial(q));
  const k = kf.xyz;
  const l = ((-p.x + dot(k, spatial(p))) * kf.w) / dot(k, k);
  return vec4(-p.x + l, p.y - k.x * l, p.z - k.y * l, p.w - k.z * l);
};

/** How the momentum changes: the slope of the Lagrangian, in a step of 0.1 along each axis. */
const force = (qt: Vec4, p: Vec4, q: Vec4) => {
  "use gpu";
  const h0 = hamiltonian(p, q);
  const d = 0.1;
  return (
    (vec4(
      lagrangian(qt, q + vec4(d, 0, 0, 0)),
      lagrangian(qt, q + vec4(0, d, 0, 0)),
      lagrangian(qt, q + vec4(0, 0, d, 0)),
      lagrangian(qt, q + vec4(0, 0, 0, d)),
    ) -
      h0) /
    d
  );
};

/**
 * One frame of a particle: its position (`field` 0) or its momentum (1). A
 * particle that fell in or flew away is spawned again, in a thick disk,
 * turning around the hole.
 */
const evolve = (
  positions: Grid<Vec4>,
  momenta: Grid<Vec4>,
  cell: Vec2,
  frame: number,
  field: number,
) => {
  "use gpu";
  let q = positions.at(cell);
  let p = momenta.at(cell);
  const r = sqrt(radius2(spatial(q)));
  if (r < HORIZON || r > DISK) {
    const rng = random(vec4(cell, frame, 0));
    const rng1 = random(vec4(cell, frame, 1));
    const spawned = vec4(
      0,
      DISK * (2 * rng.x - 1),
      DISK * (2 * rng.y - 1),
      DISK * INIT_THICK * (2 * rng.z - 1),
    );
    const r0 = sqrt(radius2(spatial(spawned)));
    if (r0 < HORIZON) {
      // Too close: it tries again on the next frame.
      return field < 0.5 ? q : p;
    }
    let around = normalize(cross(spatial(spawned), vec3(0, 0, 1)));
    around += (vec3(rng1.x, rng1.y, rng1.z) * 0.5 - 0.25) * 0.3;
    const v =
      around * (2 * (INIT_SPEED - 0.5) * clamp(1 / (0.2 + 0.08 * r0), 0, 1));
    q = spawned;
    p = vec4(-1, v.x, v.y, v.z);
  }
  let qt = raise(p, q);
  for (let i = 0; i < floor(STEPS * 16 + 1); i++) {
    qt = raise(p, q);
    const qt0 = qt;
    const dt = (0.5 * TIME_STEP) / (abs(qt.x) + 0.01);
    p += force(qt, p, q) * dt;
    qt = raise(p, q);
    q += (qt + qt0) * dt;
  }
  return field < 0.5 ? q : p / length(qt);
};

// --- The passes ---------------------------------------------------------------

/** Every particle at the center: on the first frame, they are all spawned. */
const still = () =>
  compute([SIDE, SIDE], () => {
    "use gpu";
    return vec4(0);
  });

/** One field of every particle, one frame later. One shader for the two. */
const advance = (
  positions: Grid<Vec4>,
  momenta: Grid<Vec4>,
  frame: number,
  field: number,
) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    return evolve(positions, momenta, cell, frame, field);
  });

// --- The lens -----------------------------------------------------------------

/** The distances are halved before the lens: the fit is in units of 2M. */
const SCALE = 0.5;

/** One term of the fit: a polynomial in 1 / r, times one in 1 / r0. */
const term = (
  u: number,
  u0: number,
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
) => {
  "use gpu";
  return (a + b * u + c * u * u) * (u0 + d * u0 + e * u0 * u0);
};

/**
 * Where the camera, at radius `rad0`, sees a point at radius `rad` and at
 * `angle` around the hole from it: a direction in their plane, from a fit.
 */
const bend = (angle: number, rad: number, rad0: number) => {
  "use gpu";
  const u0 = 1 / rad0;
  const sin2 =
    u0 *
    u0 *
    (7.04754591 +
      -6.402629375 * u0 +
      0.8740074635 * u0 * u0 +
      0.1803749651 * u0 * u0 * u0 +
      -0.6353146434 * u0 * u0 * u0 * u0);
  // The angle of the shadow of the hole, from its sine.
  const shadow = atan2(sqrt(sin2), sqrt(1 - sin2));
  const phi = angle / Math.PI;
  const u = 1 / rad;
  const u1 =
    term(u, u0, 1.364926577, 0.1685932577, -0.2699246109, 0.662073195, -0.08192565292) +
    term(u, u0, 1.397432804, 0.93922925, -1.440697789, -0.6124486327, 0.08207648993) +
    term(u, u0, 0.8373736739, 0.07787328213, 0.629881382, -1.737710595, 1.317086101);
  const turned =
    (Math.PI - shadow) * phi * pow(1 + pow(abs(phi), 1 / u1), -u1);
  const u2 =
    term(u, u0, 1.680511832, -1.207646728, 0.2052442878, 1.308278322, -0.8134716153) +
    term(u, u0, -0.2353648841, -1.001798153, 0.3465664983, 0.6256761551, -0.795191586) +
    term(u, u0, 0.09670770168, -0.722327888, -0.3259804845, -0.2078549862, -0.4431720078);
  const lens = pow(1 + pow(abs(phi), 1 / u2), -u2 - 1);
  return normalize(vec2(sin(turned), cos(turned) - lens * rad0 * u));
};

/** `bend`, for a point `x`, in the frame (e1, e0) of the plane it shares with the camera. */
const seen = (x: Vec3, e0: Vec3, e1: Vec3, rad0: number, wind: number) => {
  "use gpu";
  const angle = atan2(dot(x, e1), dot(x, e0));
  return bend(angle + sign(angle) * wind * Math.PI, length(x), rad0);
};

/**
 * Where the camera at `c` sees the point `x`: in the bent direction, at the
 * distance where it looks as wide as the lens makes it. `wind` 0 is the
 * direct image, 1 the one whose light went around the hole.
 */
const lens = (c: Vec3, x: Vec3, wind: number) => {
  "use gpu";
  const rad0 = length(c);
  const e0 = c / rad0;
  const n = normalize(cross(e0, x - c));
  const e1 = normalize(cross(n, e0));
  const eps = 0.05;
  const s = seen(x, e0, e1, rad0, wind);
  const s1 = seen(x + e1 * eps, e0, e1, rad0, wind);
  return c + (e0 * s.y + e1 * s.x) * (eps / distance(s, s1));
};

// --- The picture --------------------------------------------------------------

/**
 * The largest picture, in pixels. Each pixel looks at every splat, so the
 * picture costs pixels × particles.
 */
const MAX_RESOLUTION = 512;
/** The smallest splat: a point still covers about a pixel. */
const PIXEL = 0.7;
/** The height of the original's picture this one is as bright as. */
const REFERENCE = 180;

/** Where the camera is, and where it looks. */
interface Camera {
  eye: Vec3;
  forward: Vec3;
  side: Vec3;
  up: Vec3;
}

/** Where a point lands on the picture, in pixels, and its depth. */
const project = (camera: Camera, resolution: number, p: Vec3) => {
  "use gpu";
  const far = distance(camera.eye, p);
  const dir = (p - camera.eye) / far;
  const ahead = dot(dir, camera.forward);
  const at = vec2(dot(dir, camera.side), dot(dir, camera.up));
  return vec3(at * (resolution / (FOV * ahead)) + 0.5 * resolution, ahead * far);
};

/** A point of the disk on the picture, through the lens. A depth of -1: not drawn. */
const image = (camera: Camera, resolution: number, pos: Vec3, wind: number) => {
  "use gpu";
  // The fit holds outside of 3, and the lens also looks a little further in.
  if (length(pos * SCALE) < 3.05) {
    return vec3(0, 0, -1);
  }
  return project(camera, resolution, lens(camera.eye * SCALE, pos * SCALE, wind) / SCALE);
};

/** How far a point `h` away from `pos` lands from `center`, per unit. */
const slope = (
  camera: Camera,
  resolution: number,
  pos: Vec3,
  wind: number,
  center: Vec3,
  h: Vec3,
) => {
  "use gpu";
  const moved = image(camera, resolution, pos + h, wind);
  return moved.z > 0 ? (moved.xy - center.xy) / length(h) : vec2(0);
};

/**
 * The splat of a particle (column `x` below SIDE) or of its image around the
 * hole (column `x` from SIDE). `field` 0: its center, and the square of how
 * far it reaches; 1: the ellipse it covers, as a quadratic form; 2: its color.
 */
const footprint = (
  positions: Grid<Vec4>,
  momenta: Grid<Vec4>,
  camera: Camera,
  resolution: number,
  cell: Vec2,
  field: number,
) => {
  "use gpu";
  const particle = vec2(mod(cell.x, SIDE), cell.y);
  const wind = floor(cell.x / SIDE);
  const q = positions.at(particle);
  const m = momenta.at(particle);
  // The disk turns around z: it is the vertical axis of the picture.
  const pos = vec3(q.y, q.w, q.z);
  const center = image(camera, resolution, pos, wind);
  // Behind the camera, or far out of the picture: its points all miss it.
  const off = abs(center.xy - 0.5 * resolution);
  if (center.z <= 0 || max(off.x, off.y) > 2 * resolution) {
    return vec4(0, 0, -1, 0);
  }

  // The color is the speed, a channel per axis. The smaller the bokeh, the
  // brighter it is, and the fewer points it is drawn with.
  const blur = pow(random(vec4(particle, 0, 2)).x, BLUR_EXPONENT_1);
  const speed = abs(vec3(m.y, m.w, m.z));
  let color = clamp(speed * (8.5 * dot(speed, speed)) + 0.1, 0, 5) / (0.1 + blur);
  const points = clamp(
    floor((color.x + color.y + color.z) * blur * SAMPLES * MAX_SAMPLES + 1),
    1,
    1024,
  );
  color *= floor(SAMPLES * MAX_SAMPLES + 1) / points;
  // What all its points add up to, each one rounded down to 1/256.
  const light = ((floor((color * 256) / center.z) / 256) * points) * STANDS_FOR;

  // The ball its points fill, with the same spread, through the lens: an
  // ellipse, from how the picture moves along each axis.
  const ball =
    2 * BLUR_RADIUS * blur * sqrt(5 / (3 * (2 * BLUR_EXPONENT_2 + 1)));
  const h = 0.05;
  const jx = slope(camera, resolution, pos, wind, center, vec3(h, 0, 0)) * ball;
  const jy = slope(camera, resolution, pos, wind, center, vec3(0, h, 0)) * ball;
  const jz = slope(camera, resolution, pos, wind, center, vec3(0, 0, h)) * ball;
  const a = jx.x * jx.x + jy.x * jy.x + jz.x * jz.x + PIXEL * PIXEL;
  const b = jx.x * jx.y + jy.x * jy.y + jz.x * jz.y;
  const c = jx.y * jx.y + jy.y * jy.y + jz.y * jz.y + PIXEL * PIXEL;
  const det = a * c - b * b;
  if (field < 0.5) {
    const half = (a - c) * 0.5;
    return vec4(center.xy, (a + c) * 0.5 + sqrt(half * half + b * b), 1);
  }
  if (field < 1.5) {
    return vec4(c / det, -b / det, a / det, 0);
  }
  // The shadow of a ball: sqrt(1 - e), for e from 0 at its center to 1 at its
  // rim. This makes it add up to 1.
  return vec4(light * (3 / (2 * Math.PI * sqrt(det))), 0);
};

/** One field of every splat: a grid of particles for each of the two images. */
const splats = (
  positions: Grid<Vec4>,
  momenta: Grid<Vec4>,
  camera: Camera,
  resolution: number,
  field: number,
) =>
  compute([2 * SIDE, SIDE], (cell) => {
    "use gpu";
    return footprint(positions, momenta, camera, resolution, cell, field);
  });

const tanh = (x: Vec3) => {
  "use gpu";
  return 1 - 2 / (exp(x * 2) + 1);
};

/**
 * Each pixel adds the splats that cover it, then blends with the frames
 * before: `kept` is their weight, and theirs is 1.
 */
const picture = (
  centers: Grid<Vec4>,
  shapes: Grid<Vec4>,
  lights: Grid<Vec4>,
  history: Grid<Vec4>,
  kept: number,
  resolution: number,
) =>
  compute([resolution, resolution], (pixel) => {
    "use gpu";
    const at = pixel + 0.5;
    let sum = vec3(0);
    for (let y = 0; y < SIDE; y++) {
      for (let x = 0; x < 2 * SIDE; x++) {
        const splat = centers.at(vec2(x, y));
        const d = at - splat.xy;
        if (dot(d, d) > splat.z) {
          continue;
        }
        const form = shapes.at(vec2(x, y));
        const e = form.x * d.x * d.x + 2 * form.y * d.x * d.y + form.z * d.y * d.y;
        if (e < 1) {
          sum += lights.at(vec2(x, y)).xyz * sqrt(1 - e);
        }
      }
    }
    // The original multiplies by the width of its picture, and each pixel of
    // a larger picture gets fewer points: here, the brightness is that of a
    // 16:9 picture REFERENCE pixels high, whatever the size of this one.
    const scale = resolution / REFERENCE;
    const color = tanh(
      sum *
        ((EXPOSURE * 0.03 * ((16 / 9) * REFERENCE) * scale * scale) /
          (SAMPLES * MAX_SAMPLES + 1)),
    );
    return vec4((color + history.at(pixel).xyz * kept) / (1 + kept), 1);
  });

const black = (resolution: number) =>
  compute([resolution, resolution], () => {
    "use gpu";
    return vec4(0, 0, 0, 1);
  });

// --- The CPU ------------------------------------------------------------------

/** The pointer over the picture, in its pixels, from the top left. */
export interface Mouse {
  x: number;
  y: number;
  down: boolean;
}

// The particles: they stay on the GPU from one frame to the next.
let positions: Grid<Vec4> | undefined;
let momenta: Grid<Vec4> | undefined;
let history: Grid<Vec4> | undefined;
// The weight of the frames before: it adds up like the alpha of the original.
let weight = 0;
let frame = 0;

// The angles of the camera, as the original computes them from the pointer:
// as if it was at 0.1 of the width and 0.35 of the height. Press and move the
// pointer to turn it.
const angles = { x: -2 * Math.PI * 0.1, y: Math.PI * 0.35 };

const look = (mouse: Mouse | undefined, resolution: number): Camera => {
  if (mouse?.down) {
    angles.x = (-2 * Math.PI * mouse.x) / resolution + 1e-4;
    angles.y = (Math.PI * mouse.y) / resolution + 1e-4;
  }
  const s = Math.sin(angles.y);
  const out = [Math.cos(angles.x) * s, Math.cos(angles.y), Math.sin(angles.x) * s];
  const unit = (v: number[]) => v.map((c) => c / Math.hypot(...v));
  // side = out × (0, 1, 0), up = side × out.
  const side = unit([-out[2], 0, out[0]]);
  const up = unit([
    side[1] * out[2] - side[2] * out[1],
    side[2] * out[0] - side[0] * out[2],
    side[0] * out[1] - side[1] * out[0],
  ]);
  const far = 50 * RADIUS + 0.5;
  return {
    eye: vec3(out[0] * far, out[1] * far, out[2] * far),
    forward: vec3(-out[0], -out[1], -out[2]),
    side: vec3(side[0], side[1], side[2]),
    up: vec3(up[0], up[1], up[2]),
  };
};

export const render = (_time: number, mouse?: Mouse, size = 256) => {
  const resolution = Math.min(size, MAX_RESOLUTION);
  if (!positions || !momenta) {
    positions = still();
    momenta = still();
  }
  const moved = advance(positions, momenta, frame, 0);
  momenta = advance(positions, momenta, frame, 1);
  positions = moved;
  frame++;

  const camera = look(mouse, resolution);
  // While the camera turns, or once the picture changed size, the frames
  // before are dropped.
  if (
    !history ||
    history.width !== resolution ||
    mouse?.down ||
    ANIMATED_NOISE < 0.5
  ) {
    history = black(resolution);
    weight = 0;
  }
  const kept = ACCUMULATION * weight;
  weight = 1 + kept;
  history = picture(
    splats(positions, momenta, camera, resolution, 0),
    splats(positions, momenta, camera, resolution, 1),
    splats(positions, momenta, camera, resolution, 2),
    history,
    kept,
    resolution,
  );
  return history;
};
