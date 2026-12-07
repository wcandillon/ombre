// Forked from https://compute.toys/view/3203

import {
  abs,
  atan2,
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
  mix,
  mod,
  normalize,
  sin,
  sqrt,
  vec2,
  vec3,
  vec4,
  type Grid,
  type Mouse,
  type RenderContext,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

// Film membranes: a fluid surface made of oriented particles. Each particle
// has a position and a director, the normal of the film it belongs to. They
// keep their density (position-based fluids), stay flat against their
// neighbors, and turn to agree with them. Shells that bounce, spin, or fuse.
//
// In the original, the state is a set of buffers that one dispatch rewrites in
// phases. Here, every phase is a pass that returns one field of every particle:
// a grid of 64 by 64, that stays on the GPU from one frame to the next. Eleven
// passes per frame.

// --- Parameters (edit me) -----------------------------------------------------

/** 0: two shells bounce, 1: they spin against each other, 2: two discs fuse, 3: a vortex on a sphere. */
const PRESET: number = 0;
/** Iterations of the density solver. */
const ITERATIONS = 3;

const DT = 0.02;
/** The width of the Gaussian kernel: wide, so the rest spacing sits on the stable side of its peak. */
const SIGMA = 1.5;
/** How far a particle feels its neighbors. */
const CUTOFF = 3;
/** The density of a flat hexagonal sheet of spacing 1, for this sigma. */
const FLAT_DENSITY = 7.977;
/** Constraint force mixing: keeps the density solver soft. */
const SOFTNESS = 0.02;
/** How much of each density correction is applied. */
const RELAXATION = 0.5;
const MAX_STEP = 0.25;
/** The planarity force: how thin the film is. Its torque matches it. */
const PLANARITY = 8;
/** The torque that aligns directors, and curves the film. */
const ALIGNMENT = 3;
/** Radial viscosity: raise it for honey, lower it for a livelier film. */
const VISCOSITY = 0.04;
/** How much a particle's spin is smoothed with its neighbors'. */
const SPIN_FRICTION = 0.03;
/** A soft core keeps particles from pairing up. */
const CORE = 12;
const CORE_RADIUS = 0.8;
const IMPACT = 0.45;
const FUSE_IMPACT = 0.9;
/** The vortex of preset 3: its speed and its angular width. */
const VORTEX_SPEED = 1.2;
const VORTEX_WIDTH = 0.5;
const INERTIA = 0.4;

// --- The particles ------------------------------------------------------------

const SIDE = 64;
const COUNT = SIDE * SIDE;
const HALF = COUNT / 2;
const GOLDEN = 0.38196601;

// The size of what a preset starts from: a shell of half the particles, a disc
// of half of them, or a sphere of all of them. Known on the CPU, handed to the
// passes that need it.
const RADIUS =
  PRESET === 2
    ? Math.sqrt((HALF * 0.9) / Math.PI)
    : Math.sqrt(((PRESET === 3 ? COUNT : HALF) * 0.866) / (4 * Math.PI));
/** The angle at which the film curves on its own. */
const CURVATURE =
  PRESET === 2 ? 0.05 : Math.min(1 / RADIUS, 0.3);
/** A soft wall, far around everything. */
const WALL =
  PRESET === 2
    ? 3.5 * RADIUS + 12
    : PRESET === 3
      ? 2.5 * RADIUS + 8
      : 4.5 * RADIUS + 10;
const DISTANCE =
  PRESET === 2 ? 4.2 * RADIUS : PRESET === 3 ? 2.8 * RADIUS : 5.2 * RADIUS;

/** The cell of the particle numbered `j`. */
const particle = (j: number) => {
  "use gpu";
  return vec2(mod(j, SIDE), floor(j / SIDE));
};

/** The kernel, with the weight of a particle on itself as 1. */
const weight = (r2: number) => {
  "use gpu";
  return exp(-r2 / (SIGMA * SIGMA));
};

/** Its slope, at distance `r`. */
const slope = (r: number) => {
  "use gpu";
  return ((-2 * r) / (SIGMA * SIGMA)) * weight(r * r);
};

/** The `k`th of `count` points spread evenly on the unit sphere. */
const fibonacci = (k: number, count: number) => {
  "use gpu";
  const z = 1 - (2 * (k + 0.5)) / count;
  const r = sqrt(max(0, 1 - z * z));
  const a = fract(k * GOLDEN) * 2 * Math.PI;
  return vec3(r * cos(a), r * sin(a), z);
};

/** Where particle `i` starts: its position, director, velocity or spin (`field` 0 to 3). */
const initial = (i: number, field: number, radius: number) => {
  "use gpu";
  let p = vec3(0);
  let n = vec3(0, 0, 1);
  let v = vec3(0);
  let w = vec3(0);
  if (PRESET === 3) {
    // One sphere, and a Gaussian vortex around the x axis on its surface.
    n = fibonacci(i, COUNT);
    p = n * radius;
    const q = atan2(length(n.yz), n.x) / VORTEX_WIDTH;
    const f = VORTEX_SPEED * exp(-q * q);
    v = vec3(0, -f * n.z, f * n.y);
  } else {
    // Two of everything: the second half of the particles is the second one.
    const second = i >= HALF;
    const k = second ? i - HALF : i;
    const side = second ? 1 : -1;
    if (PRESET === 2) {
      // Two discs whose rims overlap.
      const rr = radius * sqrt((k + 0.5) / HALF);
      const a = fract(k * GOLDEN) * 2 * Math.PI;
      p = vec3(rr * cos(a) + side * (radius - 1), rr * sin(a), 0);
      v = vec3(-side * FUSE_IMPACT, 0, 0);
    } else {
      n = fibonacci(k, HALF);
      const rel = n * radius;
      let center = vec3(side * (radius + 2.5), second ? 0.35 * radius : 0, 0);
      let velocity = vec3(-side * IMPACT, 0, 0);
      let spin = vec3(0);
      if (PRESET === 1) {
        center = vec3(side * (radius + 2), 0, 0);
        velocity = vec3(-side * 0.5 * IMPACT, 0, 0);
        spin = vec3(0, 0, (-side * 0.35) / radius);
      }
      p = center + rel;
      v = velocity + cross(spin, rel);
      w = spin - n * dot(spin, n);
    }
  }
  return field < 0.5 ? p : field < 1.5 ? n : field < 2.5 ? v : w;
};

// --- The passes ---------------------------------------------------------------

/** One field of every particle, where they start. One shader for the four. */
const seed = (field: number, radius: number) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    return vec4(initial(cell.x + cell.y * SIDE, field, radius), 0);
  });

/** The density of every particle where it starts: the one it keeps. */
const rest = (positions: Grid<Vec4>) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    const p = positions.at(cell).xyz;
    let density = 0;
    for (let j = 0; j < COUNT; j++) {
      const d = positions.at(particle(j)).xyz - p;
      const r2 = dot(d, d);
      if (r2 < CUTOFF * CUTOFF) {
        density += weight(r2);
      }
    }
    return clamp(density, 0.8 * FLAT_DENSITY, 1.6 * FLAT_DENSITY);
  });

/** The forces: a soft core, planarity, viscosity, the wall. Returns where each particle goes. */
const predict = (
  positions: Grid<Vec4>,
  directions: Grid<Vec4>,
  velocities: Grid<Vec4>,
  wall: number,
) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    const i = cell.x + cell.y * SIDE;
    const p = positions.at(cell).xyz;
    const n = normalize(directions.at(cell).xyz);
    let v = velocities.at(cell).xyz;
    let force = vec3(0);
    for (let j = 0; j < COUNT; j++) {
      if (j === i) {
        continue;
      }
      const d = positions.at(particle(j)).xyz - p;
      const r2 = dot(d, d);
      if (r2 >= CUTOFF * CUTOFF) {
        continue;
      }
      const r = sqrt(max(r2, 1e-8));
      const u = d / r;
      const near = weight(r2);
      if (r < CORE_RADIUS) {
        const t = 1 - r / CORE_RADIUS;
        force -= u * (CORE * t * t);
      }
      // Planarity: U = K w (n.d)^2 / 2, with n the mean of the two directors.
      const mean = (n + directions.at(particle(j)).xyz) * 0.5;
      const e = dot(mean, d);
      force += mean * (PLANARITY * near * e);
      force += u * (PLANARITY * 0.5 * slope(r) * e * e);
      // Viscosity along the line between them: it cannot slow a rotation.
      const vr = dot(v - velocities.at(particle(j)).xyz, u);
      force -= u * (VISCOSITY * near * vr);
    }
    const out = length(p);
    if (out > wall) {
      force -= (p / out) * (1.5 * (out - wall));
    }
    v += force * DT;
    const speed = length(v);
    if (speed > 5) {
      v *= 5 / speed;
    }
    return vec4(p + v * DT, 1);
  });

/** Each director turns with its particle's spin. */
const turn = (directions: Grid<Vec4>, spins: Grid<Vec4>) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    const n = normalize(directions.at(cell).xyz);
    const w = spins.at(cell).xyz;
    const rate = length(w);
    if (rate > 1e-9) {
      const axis = w / rate;
      const c = cos(rate * DT);
      const s = sin(rate * DT);
      return vec4(
        normalize(n * c + cross(axis, n) * s + axis * dot(axis, n) * (1 - c)),
        0,
      );
    }
    return vec4(n, 0);
  });

/** How far each particle is from its rest density, as a Lagrange multiplier. */
const lambda = (positions: Grid<Vec4>, rests: Grid<number>) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    const i = cell.x + cell.y * SIDE;
    const p = positions.at(cell).xyz;
    const own = rests.at(cell);
    let density = 1;
    let gradient = vec3(0);
    let squares = 0;
    for (let j = 0; j < COUNT; j++) {
      if (j === i) {
        continue;
      }
      const d = p - positions.at(particle(j)).xyz;
      const r2 = dot(d, d);
      if (r2 >= CUTOFF * CUTOFF) {
        continue;
      }
      const r = sqrt(max(r2, 1e-8));
      density += weight(r2);
      const g = slope(r) / own;
      gradient += (d / max(r, 1e-6)) * g;
      squares += g * g;
    }
    return -(density / own - 1) / (dot(gradient, gradient) + squares + SOFTNESS);
  });

/** Moves each particle towards its rest density. The corrections are central: no torque. */
const apply = (
  positions: Grid<Vec4>,
  lambdas: Grid<number>,
  rests: Grid<number>,
) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    const i = cell.x + cell.y * SIDE;
    const p = positions.at(cell).xyz;
    const own = lambdas.at(cell);
    const density = rests.at(cell);
    let step = vec3(0);
    for (let j = 0; j < COUNT; j++) {
      if (j === i) {
        continue;
      }
      const d = p - positions.at(particle(j)).xyz;
      const r2 = dot(d, d);
      if (r2 >= CUTOFF * CUTOFF) {
        continue;
      }
      const r = sqrt(max(r2, 1e-8));
      const g = slope(r) / density;
      step += (d / max(r, 1e-6)) * (((own + lambdas.at(particle(j))) * g) / density);
    }
    step *= RELAXATION;
    const size = length(step);
    if (size > MAX_STEP) {
      step *= MAX_STEP / size;
    }
    return vec4(p + step, 1);
  });

/** The velocity: how far each particle went this frame. */
const velocity = (moved: Grid<Vec4>, positions: Grid<Vec4>) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    let v = (moved.at(cell).xyz - positions.at(cell).xyz) / DT;
    const speed = length(v);
    if (speed > 5) {
      v *= 5 / speed;
    }
    return vec4(v, 0);
  });

/** The spin: the torques of alignment and planarity, and friction with the neighbors'. */
const spin = (
  positions: Grid<Vec4>,
  directions: Grid<Vec4>,
  spins: Grid<Vec4>,
  bend: number,
) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    const i = cell.x + cell.y * SIDE;
    const p = positions.at(cell).xyz;
    const n = normalize(directions.at(cell).xyz);
    let w = spins.at(cell).xyz;
    let pull = vec3(0);
    let friction = vec3(0);
    for (let j = 0; j < COUNT; j++) {
      if (j === i) {
        continue;
      }
      const d = positions.at(particle(j)).xyz - p;
      const r2 = dot(d, d);
      if (r2 >= CUTOFF * CUTOFF) {
        continue;
      }
      const u = d / sqrt(max(r2, 1e-8));
      const near = weight(r2);
      const other = directions.at(particle(j)).xyz;
      pull += (u * (dot(other, u) + bend) - other) * (near * ALIGNMENT);
      const e = dot((n + other) * 0.5, d);
      pull += d * (PLANARITY * near * e * 0.5);
      friction += (spins.at(particle(j)).xyz - w) * (SPIN_FRICTION * near);
    }
    w += (friction - cross(n, pull)) * (DT / INERTIA);
    // A director only turns: no spin around itself.
    w -= n * dot(n, w);
    const rate = length(w);
    if (rate > 8) {
      w *= 8 / rate;
    }
    return vec4(w, 0);
  });

// --- The picture --------------------------------------------------------------

/**
 * The height of the largest picture, in pixels. Each pixel looks at every
 * particle, so the picture costs pixels × particles: the playground asks for
 * more on a large screen, and gets this. At 16:9, 683 by 384.
 */
const MAX_HEIGHT = 384;
const FOCAL = 2.0702;

/** Where the camera is, and where it looks. */
interface Camera {
  eye: Vec3;
  forward: Vec3;
  side: Vec3;
  up: Vec3;
}

/**
 * Where each particle lands on a picture of `size` pixels: its center, its
 * depth, and its radius in pixels. The field of view is the height's.
 */
const project = (positions: Grid<Vec4>, camera: Camera, size: Vec2) =>
  compute([SIDE, SIDE], (cell) => {
    "use gpu";
    const v = positions.at(cell).xyz - camera.eye;
    const depth = dot(camera.forward, v);
    if (depth < 0.5) {
      return vec4(-1, -1, -1, 0);
    }
    const ndc = vec2(dot(camera.side, v), dot(camera.up, v)) * (FOCAL / depth);
    const radius = clamp((size.y * 0.42) / depth, (1.5 * size.y) / 720, (26 * size.y) / 720);
    return vec4(
      0.5 * size.x + 0.5 * ndc.x * size.y,
      (0.5 - 0.5 * ndc.y) * size.y,
      depth,
      0.5 * radius,
    );
  });

/**
 * Each pixel finds the nearest particle that covers it, and shades it as a
 * small sphere, in the color of its director. Without atomics, a pixel looks
 * at every particle: the original splats them with an atomic min instead.
 */
const image = (
  projected: Grid<Vec4>,
  directions: Grid<Vec4>,
  camera: Camera,
  size: Vec2,
) =>
  compute([size.x, size.y], (pixel) => {
    "use gpu";
    const at = pixel + 0.5;
    // From the middle, in heights: the glow behind the film stays round.
    const uv = (at - 0.5 * size) / size.y;
    let color = mix(
      vec3(0.016, 0.02, 0.03),
      vec3(0.043, 0.055, 0.082),
      clamp(1 - 0.85 * dot(uv, uv) * 2.2, 0, 1),
    );
    let nearest = 1e9;
    let found = -1;
    let offset = 0;
    for (let j = 0; j < COUNT; j++) {
      const splat = projected.at(particle(j));
      if (splat.z <= 0) {
        continue;
      }
      const c = (at - splat.xy) / splat.w;
      const d2 = dot(c, c);
      if (d2 > 1) {
        continue;
      }
      const depth = splat.z - 0.5 * sqrt(1 - d2);
      if (depth < nearest) {
        nearest = depth;
        found = j;
        offset = d2;
      }
    }
    if (found >= 0) {
      const n = normalize(directions.at(particle(found)).xyz);
      const seen = vec3(
        dot(camera.side, n),
        dot(camera.up, n),
        -dot(camera.forward, n),
      );
      const base = mix(vec3(0.42, 0.55, 0.72), n * 0.5 + 0.5, 0.85);
      const light = abs(dot(seen, normalize(vec3(0.35, 0.65, 0.67))));
      const l4 = light * light * light * light;
      const ball = sqrt(max(1 - offset, 0));
      color =
        base * (0.28 + 0.62 * light) * (0.55 + 0.45 * ball) +
        vec3(0.1) * (l4 * l4 * l4);
    }
    return vec4(color, 1);
  });

// --- The CPU ------------------------------------------------------------------

// The state of every particle: it stays on the GPU from one frame to the next.
let positions: Grid<Vec4> | undefined;
let directions: Grid<Vec4> | undefined;
let velocities: Grid<Vec4> | undefined;
let spins: Grid<Vec4> | undefined;
let rests: Grid<number> | undefined;

// The camera orbits the middle. Dragging turns it, by 0.007 radians per unit
// of the scene; otherwise it drifts.
const orbit = { yaw: 0.5, pitch: 0.32, dragging: false, x: 0, y: 0 };

const look = (mouse: Mouse): Camera => {
  if (mouse.down) {
    if (orbit.dragging) {
      orbit.yaw += (mouse.x - orbit.x) * 0.007;
      orbit.pitch = Math.min(
        Math.max(orbit.pitch + (mouse.y - orbit.y) * 0.007, -1.5),
        1.5,
      );
    }
    Object.assign(orbit, { dragging: true, x: mouse.x, y: mouse.y });
  } else {
    orbit.dragging = false;
    orbit.yaw += 0.0015;
  }
  const [cy, sy] = [Math.cos(orbit.yaw), Math.sin(orbit.yaw)];
  const [cp, sp] = [Math.cos(orbit.pitch), Math.sin(orbit.pitch)];
  return {
    eye: vec3(DISTANCE * cp * sy, DISTANCE * sp, DISTANCE * cp * cy),
    forward: vec3(-cp * sy, -sp, -cp * cy),
    side: vec3(cy, 0, -sy),
    up: vec3(-sp * sy, cp, -sp * cy),
  };
};

export const render = ({ mouse, width, height }: RenderContext) => {
  // The picture, as large as asked up to MAX_HEIGHT, in the same proportions.
  const h = Math.min(height, MAX_HEIGHT);
  const size = vec2(Math.round((h * width) / height), h);
  if (!positions || !directions || !velocities || !spins || !rests) {
    positions = seed(0, RADIUS);
    directions = seed(1, RADIUS);
    velocities = seed(2, RADIUS);
    spins = seed(3, RADIUS);
    rests = rest(positions);
  } else {
    let moved = predict(positions, directions, velocities, WALL);
    const turned = turn(directions, spins);
    for (let k = 0; k < ITERATIONS; k++) {
      moved = apply(moved, lambda(moved, rests), rests);
    }
    velocities = velocity(moved, positions);
    spins = spin(moved, turned, spins, Math.sin(CURVATURE));
    positions = moved;
    directions = turned;
  }
  const camera = look(mouse);
  return image(project(positions, camera, size), directions, camera, size);
};
