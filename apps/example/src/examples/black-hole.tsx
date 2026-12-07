// Forked from https://compute.toys/view/202
//
// Black Hole Particles Bokeh, by michael0884, itself forked from
// https://compute.toys/view/31. 16384 particles fall along the geodesics of a
// spinning black hole (the Kerr metric), seen through a lens: a particle out
// of the focal plane is a disc of light, larger the further out it is. Press
// and drag to turn the camera.
//
// The original bins its particles with atomics: each one adds its id to the
// cells of the screen its disc covers. A Rétine pass only writes its own cell,
// so the binning is turned around: each tile of the screen looks at every
// particle and keeps those whose disc reaches it. Four passes a frame:
//
// 1. Each particle takes a few steps along its geodesic.
// 2. Each particle is projected: a disc on the screen, its radius and color.
// 3. Each tile of the screen lists the discs that reach it.
// 4. Each pixel adds up the discs its tile listed.

import {
  abs,
  atan2,
  clamp,
  compute,
  cos,
  cross,
  dot,
  exp,
  f32,
  floor,
  length,
  max,
  mix,
  mod,
  normalize,
  pow,
  smoothstep,
  sqrt,
  step,
  u32,
  vec2,
  vec3,
  vec4,
  type Grid,
  type RenderContext,
  type List,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

// --- Parameters (edit me): the sliders of the original ------------------------

/** The side of the square of particles: 128 by 128. */
const PARTICLES = 128;
const TIME_STEP = 0.072;
/** Steps along the geodesic, per frame. */
const STEPS = 7;
/** The spin of the black hole, and its charge. Its mass is 1. */
const KERR_A = 0.876;
const KERR_Q = 0;
/** How fast the particles start, and how thick their disc is. */
const INIT_SPEED = 0.719;
const INIT_THICK = 0.22;
/** The camera: its distance, and where it focuses. */
const RADIUS = 1;
const FOCAL_PLANE = 0.53;
const BLUR_RADIUS = 0.743;
const EXPOSURE = 0.369;
const GAMMA = 0.827;
const FOV = 0.8;

/**
 * A tile is 16 pixels in a picture 540 high, and grows with the picture: the
 * discs do too, so a tile reaches as many whatever the size. It lists 1024 at
 * most; the busiest ones, in the middle of the disc, reach about 750.
 */
const TILE = 16 / 540;
/**
 * The original was tuned on a picture 504 pixels high: everything in pixels,
 * the discs among them, is scaled from there.
 */
const REFERENCE = 504;

// --- Random numbers: PCG 4D, on u32 -------------------------------------------

interface Seed {
  x: u32;
  y: u32;
  z: u32;
  w: u32;
}

const pcg4d = (seed: Seed): Seed => {
  "use gpu";
  let x = seed.x * 1664525 + 1013904223;
  let y = seed.y * 1664525 + 1013904223;
  let z = seed.z * 1664525 + 1013904223;
  let w = seed.w * 1664525 + 1013904223;
  x += y * w;
  y += z * x;
  z += x * y;
  w += y * z;
  x ^= x >> 16;
  y ^= y >> 16;
  z ^= z >> 16;
  w ^= w >> 16;
  x += y * w;
  y += z * x;
  z += x * y;
  w += y * z;
  return { x, y, z, w };
};

/** Four numbers from 0 to 1. */
const unit = (seed: Seed) => {
  "use gpu";
  return vec4(f32(seed.x), f32(seed.y), f32(seed.z), f32(seed.w)) / 4294967295;
};

// --- The Kerr metric, in Kerr-Schild coordinates -------------------------------
//
// A point is (t, x, y, z). The metric is the flat one plus f k kᵀ, so the
// original's 4 by 4 matrices are written here as what they compute.

/** The space part of a point. */
const space = (q: Vec4) => {
  "use gpu";
  return vec3(q.y, q.z, q.w);
};

/** The square of the radius of the ellipsoid of the metric through `p`. */
const radius2 = (p: Vec3) => {
  "use gpu";
  const rho = dot(p, p) - KERR_A * KERR_A;
  return 0.5 * (rho + sqrt(rho * rho + (2 * KERR_A * p.z) * (2 * KERR_A * p.z)));
};

/** The vector k of the metric at `p`, and its factor f. */
const kerr = (p: Vec3) => {
  "use gpu";
  const r2 = radius2(p);
  const r = sqrt(r2);
  const inv = 1 / (r2 + KERR_A * KERR_A + 1e-3);
  const k = vec3((r * p.x - KERR_A * p.y) * inv, (r * p.y + KERR_A * p.x) * inv, p.z / (r + 1e-4));
  const f = (r2 * (2 * r - KERR_Q * KERR_Q)) / (r2 * r2 + (KERR_A * p.z) * (KERR_A * p.z) + 1e-3);
  return vec4(k, f);
};

/** The flat metric, (-1, 1, 1, 1), applied twice to `v`. */
const flat = (v: Vec4) => {
  "use gpu";
  return -v.x * v.x + v.y * v.y + v.z * v.z + v.w * v.w;
};

/** The Lagrangian: the metric at `q` applied twice to the velocity `qt`. */
const lagrangian = (qt: Vec4, q: Vec4) => {
  "use gpu";
  const k = kerr(space(q));
  const c = dot(vec4(1, k.x, k.y, k.z), qt);
  return flat(qt) + k.w * c * c;
};

/**
 * The Hamiltonian: the inverse metric applied twice to the momentum `p`. The
 * inverse metric is the flat one minus (f / |k|²) a aᵀ, with a = (-1, k).
 */
const hamiltonian = (p: Vec4, q: Vec4) => {
  "use gpu";
  const k = kerr(space(q));
  const a = vec4(-1, k.x, k.y, k.z);
  const c = dot(a, p);
  return flat(p) - (k.w / dot(k.xyz, k.xyz)) * c * c;
};

/** The velocity of the momentum `p` at `q`. */
const fromMomentum = (p: Vec4, q: Vec4) => {
  "use gpu";
  const k = kerr(space(q));
  const a = vec4(-1, k.x, k.y, k.z);
  return vec4(-p.x, p.y, p.z, p.w) - a * ((k.w / dot(k.xyz, k.xyz)) * dot(a, p));
};

const gradient = (q: Vec4, qt: Vec4, p: Vec4) => {
  "use gpu";
  const h = hamiltonian(p, q);
  const delta = 0.1;
  return (
    vec4(
      lagrangian(qt, q + vec4(delta, 0, 0, 0)),
      lagrangian(qt, q + vec4(0, delta, 0, 0)),
      lagrangian(qt, q + vec4(0, 0, delta, 0)),
      lagrangian(qt, q + vec4(0, 0, 0, delta)),
    ) - h
  ) / delta;
};

// --- 1. The particles ---------------------------------------------------------

interface Particle {
  position: Vec4;
  velocity: Vec4;
}

/** Each particle takes `STEPS` steps; one that fell in or flew away starts again. */
const simulate = (particles: Grid<Particle>, frame: number) =>
  compute([PARTICLES, PARTICLES], (cell) => {
    "use gpu";
    let particle = particles.at(cell);
    const r = sqrt(radius2(space(particle.position)));
    if (frame === 0 || r < 0.9 || r > 30) {
      const first = pcg4d({ x: u32(cell.x), y: u32(cell.y), z: 0, w: u32(frame) });
      const rng = unit(first);
      const rng1 = unit(pcg4d(first));
      const at = 30 * (2 * rng.xyz - 1) * vec3(1, 1, INIT_THICK);
      const r0 = sqrt(radius2(at));
      if (r0 < 0.9) {
        return particle;
      }
      // Around the axis of the spin, and a little off it.
      const around = normalize(cross(at, vec3(0, 0, 1))) + 0.3 * (rng1.xyz * 0.5 - 0.25);
      const speed = 2 * (INIT_SPEED - 0.5) * clamp(1 / (0.2 + 0.08 * r0), 0, 1);
      particle = { position: vec4(0, at.x, at.y, at.z), velocity: vec4(-1, around.x * speed, around.y * speed, around.z * speed) };
    }
    let q = particle.position;
    let p = particle.velocity;
    let qt = vec4(0);
    for (let i = 0; i < STEPS; i++) {
      qt = fromMomentum(p, q);
      const qt0 = qt;
      const dt = (0.5 * TIME_STEP) / (abs(qt.x) + 0.01);
      p += gradient(q, qt, p) * dt;
      qt = fromMomentum(p, q);
      q += (qt + qt0) * dt;
    }
    return { position: q, velocity: p / length(qt) };
  });

// --- 2. The discs -------------------------------------------------------------

interface Camera {
  eye: Vec3;
  /** The axes of the camera: forward, right and up. */
  x: Vec3;
  y: Vec3;
  z: Vec3;
}

/** A particle on the screen: in pixels, and its color. A radius of 0 is off screen. */
interface Disc {
  at: Vec2;
  radius: number;
  color: Vec3;
}

/** `p` on the screen, in pixels, and its depth. */
const project = (camera: Camera, p: Vec3, size: Vec2) => {
  "use gpu";
  const distance = length(p - camera.eye);
  const dir = (p - camera.eye) / distance;
  const s = vec3(-dot(dir, camera.x), dot(dir, camera.y), dot(dir, camera.z));
  return vec3((vec2(s.y, s.z) * size.y) / (FOV * s.x) + 0.5 * size, s.x * distance);
};

const hue = (v: number) => {
  "use gpu";
  return 0.6 + 0.6 * cos(6.3 * v + vec3(0, 23, 21));
};

const discs = (particles: Grid<Particle>, camera: Camera, width: number, height: number) =>
  compute([PARTICLES, PARTICLES], (cell) => {
    "use gpu";
    const size = vec2(width, height);
    const { position, velocity } = particles.at(cell);
    const projected = project(camera, vec3(position.y, position.w, position.z), size);
    if (projected.x < 0 || projected.y < 0 || projected.x >= width || projected.y >= height || projected.z < 0) {
      return { at: vec2(0), radius: 0, color: vec3(0) };
    }
    // Its color is the direction it goes in, a little off for each particle.
    const id = cell.x + cell.y * PARTICLES;
    const angle = atan2(velocity.y, velocity.z + 0.000001) / 6.28 + (unit(pcg4d({ x: u32(id), y: 0, z: 0, w: 0 })).x - 0.5) * 0.33;
    // Out of the focal plane, a disc of light: as bright, all told, whatever its size.
    const radius = clamp(2 * BLUR_RADIUS * abs(projected.z - 100 * FOCAL_PLANE), 1.5, 32) * (height / REFERENCE);
    return { at: vec2(projected.x, projected.y), radius, color: (20 * hue(angle)) / (radius * radius) };
  });

// --- 3. The tiles -------------------------------------------------------------

/** The cell of the disc of the particle `id`. */
const cellOf = (id: number) => {
  "use gpu";
  return vec2(mod(id, PARTICLES), floor(id / PARTICLES));
};

/** Whether `disc` reaches the tile around `center`, `side` pixels wide. */
const reaches = (disc: Disc, center: Vec2, side: number) => {
  "use gpu";
  return disc.radius > 0 && length(max(abs(disc.at - center) - side / 2, vec2(0))) < disc.radius;
};

// --- 4. The picture -----------------------------------------------------------

/** The sRGB encoding compute.toys applies to its screen. */
const srgb = (linear: Vec3) => {
  "use gpu";
  const c = max(linear, vec3(0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1 / 2.4)) - 0.055, step(vec3(0.0031308), c));
};

/** Each tile keeps the ids of the discs that reach it; each pixel adds those up. */
const show = (all: Grid<Disc>, ids: number[], width: number, height: number) => {
  const side = TILE * height;
  const tiles = compute([Math.ceil(width / side), Math.ceil(height / side)], (tile) => {
    "use gpu";
    const center = (tile + 0.5) * side;
    const kept: List<number, 1024> = ids.filter((id) => reaches(all.at(cellOf(id)), center, side));
    return kept;
  });
  return compute([width, height], (pixel) => {
    "use gpu";
    let color = vec3(0);
    for (const id of tiles.at(floor(pixel / side))) {
      const disc = all.at(cellOf(id));
      color += disc.color * smoothstep(disc.radius, disc.radius - 1, length(pixel - disc.at));
    }
    const exposure = (width * height * EXPOSURE) / (896 * 504);
    color = 1 - exp(-exposure * color);
    return vec4(srgb(pow(color, vec3(3 * GAMMA))), 1);
  });
};

// --- The CPU ------------------------------------------------------------------

/** The camera, from two angles: around the black hole, and above it. */
const cameraAt = (ax: number, ay: number): Camera => {
  const a = ay + 1.8;
  const x = vec3(Math.cos(ax) * Math.sin(a), Math.cos(a), Math.sin(ax) * Math.sin(a));
  const y = normalize(cross(x, vec3(0, 1, 0)));
  const z = normalize(cross(y, x));
  const distance = 50 * RADIUS + 0.5;
  return { eye: vec3(x.x * distance, x.y * distance, x.z * distance), x, y, z };
};

/** The ids of the particles, for the tiles to pick from. */
const IDS = Array.from({ length: PARTICLES * PARTICLES }, (_, i) => i);

let particles: Grid<Particle> | undefined;
let angle = { x: 1e-4, y: 1e-4 };

export const render = ({ frame, mouse, width, height }: RenderContext) => {
  if (frame === 0 || !particles) {
    particles = compute([PARTICLES, PARTICLES], () => {
      "use gpu";
      return { position: vec4(0), velocity: vec4(0) };
    });
  }
  if (mouse.down) {
    angle = { x: (mouse.x / 1920) * -2 * Math.PI + 1e-4, y: (mouse.y / 1080) * Math.PI + 1e-4 };
  }
  particles = simulate(particles, frame);
  const all = discs(particles, cameraAt(angle.x, angle.y), width, height);
  return show(all, IDS, width, height);
};
