// Forked from https://compute.toys/view/88
//
// "float atomic add", by lomateron, from https://www.shadertoy.com/view/cdjXWK.
// A cube of 128 by 128 by 128 voxels, each holding a velocity and a density,
// that flows into itself, seen through a camera that circles it. Press to
// turn the camera yourself.
//
// The original moves each voxel by scattering it: a voxel adds itself, with
// atomics, to the 27 voxels around where its velocity takes it. A Rétine pass
// only writes its own cell, and has no atomics: so the scatter is turned
// around, into a gather. Each voxel looks at the voxels that can reach it and
// adds up what each one sends it, with the same weights. It only looks two
// voxels away, so a voxel moves at most one voxel a frame: the few that go
// faster, fewer than 1 in 200, are held back. Nothing is lost on the way.
//
// Three passes a frame: the velocities, the flow, the picture. The cube is a
// grid of 2048 by 1024 cells: 128 slices of 128 by 128, 16 to a row.

import {
  abs,
  clamp,
  compute,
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
  sqrt,
  step,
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

/** The side of the cube, in voxels, and how many slices a row of the grid holds. */
const REZ = 128;
const ROW = 16;
/** How far a voxel looks for velocity, and how far it can move, in voxels. */
const READ = 3;

// --- The cube in a grid -------------------------------------------------------

/** The cell of the grid that holds the voxel `v`. */
const cellOf = (v: Vec3) => {
  "use gpu";
  return vec2(v.x + REZ * mod(v.z, ROW), v.y + REZ * floor(v.z / ROW));
};

/** The voxel a cell of the grid holds. */
const voxelOf = (cell: Vec2) => {
  "use gpu";
  return vec3(mod(cell.x, REZ), mod(cell.y, REZ), floor(cell.x / REZ) + ROW * floor(cell.y / REZ));
};

/** The voxel at `v`, the cube wrapping around on every side. */
const at = (cube: Grid<Vec4>, v: Vec3) => {
  "use gpu";
  return cube.at(cellOf(mod(floor(v), vec3(REZ))));
};

// --- The flow -----------------------------------------------------------------

/** Where the flow starts: a knot of velocity in the middle of the cube. */
const start = () =>
  compute([REZ * ROW, (REZ * REZ) / ROW], (cell) => {
    "use gpu";
    const u = ((voxelOf(cell) + 0.5) / REZ - 0.5) * 7;
    return vec4(0, 0, 0, 0.1) - vec4(u.z, u.x, u.y, 0) / exp(dot(u, u));
  });

/** Each voxel's velocity turns toward the neighbors with more of it. */
const accelerate = (cube: Grid<Vec4>) =>
  compute([REZ * ROW, (REZ * REZ) / ROW], (cell) => {
    "use gpu";
    const p = voxelOf(cell);
    const d = cube.at(cell);
    const mine = length(d.xyz);
    let v = vec3(0);
    for (let z = -READ; z <= READ; z++) {
      for (let y = -READ; y <= READ; y++) {
        for (let x = -READ; x <= READ; x++) {
          const xyz = vec3(x, y, z);
          const l = dot(xyz, xyz);
          if (l > 0.1 && l < READ * READ + 0.1) {
            const theirs = length(at(cube, p + xyz).xyz);
            v += ((xyz / sqrt(l)) * (theirs - mine)) / exp(l * 0.3);
          }
        }
      }
    }
    return d + vec4(v * 0.01, 0);
  });

/**
 * The share of a voxel that lands `k` voxels from where its velocity takes it,
 * along one axis: `offset` is where in that voxel it lands. The three axes
 * multiply, and the 27 shares add up to 1.
 */
const share = (offset: number, k: number) => {
  "use gpu";
  const total = exp(-(offset - 1) * (offset - 1)) + exp(-offset * offset) + exp(-(offset + 1) * (offset + 1));
  return exp(-(offset + k) * (offset + k)) / total;
};

/** Each voxel adds up what the voxels that reach it send it. */
const flow = (cube: Grid<Vec4>) =>
  compute([REZ * ROW, (REZ * REZ) / ROW], (cell) => {
    "use gpu";
    const q = voxelOf(cell);
    let sum = vec4(0);
    for (let z = -2; z <= 2; z++) {
      for (let y = -2; y <= 2; y++) {
        for (let x = -2; x <= 2; x++) {
          // A voxel `delta` away from this one, and where it goes.
          const delta = vec3(x, y, z);
          const d = at(cube, q - delta);
          const moved = d.xyz + 0.5;
          const shift = clamp(floor(moved), vec3(-1), vec3(1));
          const offset = 0.5 - fract(moved);
          const k = delta - shift;
          if (max(abs(k.x), max(abs(k.y), abs(k.z))) <= 1) {
            sum += d * share(offset.x, k.x) * share(offset.y, k.y) * share(offset.z, k.z);
          }
        }
      }
    }
    return sum;
  });

// --- The picture --------------------------------------------------------------

/** The sRGB encoding compute.toys applies to its screen. */
const srgb = (linear: Vec3) => {
  "use gpu";
  const c = max(linear, vec3(0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1 / 2.4)) - 0.055, step(vec3(0.0031308), c));
};

/** The cube, its voxels absorbing the light and glowing, seen from `eye`. */
const show = (cube: Grid<Vec4>, eye: Vec3, width: number, height: number) =>
  compute([width, height], (pixel) => {
    "use gpu";
    const u = (2 * (pixel + 0.5) - vec2(width, height)) / height;
    const forward = normalize(eye) * -1;
    const right = normalize(vec3(forward.z, 0, -forward.x));
    const up = cross(forward, right);
    const local = normalize(vec3(u, 2));
    const ray = right * local.x + up * local.y + forward * local.z;
    const inverse = 1 / ray;
    const sides = step(vec3(0), ray) * 2 - 1;

    // Where the ray enters the cube, from -1 to 1, unless it starts inside.
    const inside = step(eye, vec3(1)) * step(vec3(-1), eye);
    const tMin = (vec3(-1) - eye) * inverse;
    const tMax = (vec3(1) - eye) * inverse;
    const t1 = min(tMin, tMax);
    const t2 = max(tMin, tMax);
    const tNear = max(max(t1.x, t1.y), t1.z);
    const tFar = min(min(t2.x, t2.y), t2.z);
    const hits = tFar > tNear ? 1 : 0;

    // In voxels, from 0 to REZ.
    let p = ((eye + ray * tNear * (1 - inside.x * inside.y * inside.z) * 1.001) * 0.5 + 0.5) * REZ;
    const along = abs(inverse);
    let light = vec4(1);
    let glow = vec4(0);
    for (let i = 0; i < 2 * REZ; i++) {
      // Across one voxel.
      const g = (1 - fract(p * sides)) * along;
      const l = min(min(g.x, g.y), g.z);
      const t = abs(cube.at(cellOf(clamp(floor(p), vec3(0), vec3(REZ - 1)))));
      const left = light * max(1 - dot(t, t) * l * 0.3, 0);
      glow += (light - left) * t;
      light = left;
      p += ray * l * 1.001;
      const o = abs((p * 2) / REZ - 1);
      if (o.x >= 1 || o.y >= 1 || o.z >= 1) {
        break;
      }
    }
    return vec4(srgb(glow.xyz * hits), 1);
  });

// --- The CPU ------------------------------------------------------------------

let cube: Grid<Vec4> | undefined;

export const render = ({ time, frame, mouse, width, height }: RenderContext) => {
  cube = frame === 0 || !cube ? start() : accelerate(cube);
  cube = flow(cube);
  // The camera circles the cube; pressed, it follows the pointer.
  const m = { x: (2 * mouse.x - 1920) / 1080, y: (2 * mouse.y - 1080) / 1080 };
  const eye = mouse.down
    ? vec3(Math.cos(m.x) * 2, m.y * 2, Math.sin(m.x) * 2)
    : vec3(
        Math.cos(Math.sin(time * 0.11) * 3) * 2,
        Math.cos(time * 0.7) * 0.6,
        Math.sin(Math.cos(time * 0.17) * 3) * 2,
      );
  return show(cube, eye, width, height);
};
