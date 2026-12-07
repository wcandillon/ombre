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

// A solid is a function of a point in space that returns a distance.
type Solid = (p: Vec3) => number;

interface Thing {
  solid: Solid;
  /** Its albedo, in linear light. */
  color: Vec3;
}

// Two kinds of solid. Each one closes over its own props, on the CPU.
const sphere = ({ c, r }: { c: Vec3; r: number }): Solid => (p) => {
  "use gpu";
  return length(p - c) - r;
};

const box = ({ c, half }: { c: Vec3; half: Vec3 }): Solid => (p) => {
  "use gpu";
  const q = abs(p - c) - half;
  return length(max(q, 0)) + min(max(q.x, max(q.y, q.z)), 0) - 0.05;
};

// The scene is the nearest of its things, and of the floor: the plane y = 0.
const nearest = (things: Thing[], p: Vec3) => {
  "use gpu";
  let d = p.y;
  for (const { solid } of things) {
    d = min(d, solid(p));
  }
  return d;
};

/**
 * A checkerboard, averaged over `w`, the footprint of the pixel on the floor:
 * it stays sharp near the camera and turns grey far away, without aliasing.
 */
const checkers = (p: Vec2, w: Vec2) => {
  "use gpu";
  const i =
    ((abs(fract((p - w * 0.5) * 0.5) - 0.5) - abs(fract((p + w * 0.5) * 0.5) - 0.5)) * 2) / w;
  return 0.5 - 0.5 * i.x * i.y;
};

/** The albedo of the nearest thing in `xyz`, and how shiny it is in `w`. */
const materialAt = (things: Thing[], p: Vec3, footprint: number) => {
  "use gpu";
  let best = p.y;
  const f = checkers(p.xz * 2, vec2(footprint * 2 + 0.001));
  let found = vec4(vec3(0.15 + f * 0.05), 0.4);
  for (const { solid, color } of things) {
    const d = solid(p);
    if (d < best) {
      best = d;
      found = vec4(color, 1);
    }
  }
  return found;
};

/** The normal, from four samples at the corners of a tetrahedron. */
const normalAt = (things: Thing[], p: Vec3) => {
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
    n += e * nearest(things, p + e * 0.0005);
  }
  return normalize(n);
};

/** How much light gets from `rd` to `ro`: 0 in the shadow, 1 in the open. */
const softShadow = (things: Thing[], ro: Vec3, rd: Vec3) => {
  "use gpu";
  let res = 1;
  let t = 0.02;
  for (let i = 0; i < 32; i++) {
    const h = nearest(things, ro + rd * t);
    res = min(res, clamp((8 * h) / t, 0, 1));
    t += clamp(h, 0.02, 0.3);
    if (res < 0.004 || t > 6) {
      break;
    }
  }
  return res * res * (3 - 2 * res);
};

/** Ambient occlusion: how much of the scene is close, along the normal. */
const occlusion = (things: Thing[], p: Vec3, n: Vec3) => {
  "use gpu";
  let occ = 0;
  let sca = 1;
  for (let i = 0; i < 5; i++) {
    const h = 0.01 + (0.24 * i) / 4;
    const d = nearest(things, p + n * h);
    occ += (h - d) * sca;
    sca *= 0.9;
    if (occ > 0.35) {
      break;
    }
  }
  return clamp(1 - 2 * occ, 0, 1) * (0.5 + 0.5 * n.y);
};

// A tile is 8 by 8 pixels: the first pass runs once for 64 of them.
const TILE = 8;
const FAR = 40;
const FOCAL = 1.5;

const SKY = vec3(0.7, 0.75, 0.9);
const SUN = vec3(1.3, 1, 0.7);
/** Towards the sun. */
const LIGHT = vec3(-0.6656, 0.4992, 0.5547);

// `size` is the size of the picture, in pixels: its height goes from -1 to 1.
const rayThrough = (pixel: Vec2, size: Vec2) => {
  "use gpu";
  const uv = (pixel * 2 - size) / size.y;
  // The camera looks a little down, at the floor.
  return normalize(vec3(uv.x, -uv.y - 0.3, -FOCAL));
};

/** The sky along `rd`, in linear light. */
const skyAlong = (rd: Vec3) => {
  "use gpu";
  return SKY - vec3(max(rd.y, 0) * 0.4);
};

/** Linear light to the screen: the picture is shown as it is, in sRGB. */
const toScreen = (col: Vec3) => {
  "use gpu";
  return vec4(pow(clamp(col, 0, 1), 0.4545), 1);
};

/** The light that leaves `at`, a point of the scene, towards the eye along `rd`. */
const shade = (things: Thing[], at: Vec3, rd: Vec3, t: number, height: number) => {
  "use gpu";
  const n = normalAt(things, at);
  const mirror = reflect(rd, n);
  // How wide a pixel is, on the floor at that distance.
  const footprint = (t * 2) / (height * FOCAL * max(abs(rd.y), 0.05));
  const material = materialAt(things, at, footprint);
  const col = material.xyz;
  const ks = material.w;
  const occ = occlusion(things, at, n);
  const lifted = at + n * 0.002;
  let lin = vec3(0);

  // The sun: diffuse, and a highlight that brightens at grazing angles.
  const hal = normalize(LIGHT - rd);
  const sunDif = clamp(dot(n, LIGHT), 0, 1) * softShadow(things, lifted, LIGHT);
  const sunSpe =
    pow(clamp(dot(n, hal), 0, 1), 32) *
    sunDif *
    (0.04 + 0.96 * pow(clamp(1 - dot(hal, LIGHT), 0, 1), 5));
  lin += col * SUN * (2.2 * sunDif);
  lin += SUN * (6 * sunSpe * ks);

  // The sky: from above, and reflected.
  const skyDif = sqrt(clamp(0.5 + 0.5 * n.y, 0, 1)) * occ;
  const skySpe =
    smoothstep(-0.2, 0.2, mirror.y) *
    skyDif *
    (0.04 + 0.96 * pow(clamp(1 + dot(n, rd), 0, 1), 5)) *
    softShadow(things, lifted, mirror);
  lin += col * vec3(0.4, 0.6, 1.15) * (0.6 * skyDif);
  lin += vec3(0.4, 0.6, 1.3) * (2 * skySpe * ks);

  // The light that bounces back from the floor, opposite the sun.
  const backDif =
    clamp(dot(n, normalize(vec3(-LIGHT.x, 0, -LIGHT.z))), 0, 1) * clamp(1 - at.y, 0, 1) * occ;
  lin += col * (0.55 * 0.25 * backDif);

  // Light under the surface, at grazing angles.
  lin += col * (0.25 * pow(clamp(1 + dot(n, rd), 0, 1), 2) * occ);

  // Fog.
  return mix(lin, skyAlong(rd), 1 - exp(-0.00005 * t * t * t));
};

// What a pixel renders when its tile found nothing: no march at all.
const Sky = () => {
  "use gpu";
  const { globalInvocationId, gridSize } = useCompute();
  const p = globalInvocationId + 0.5;
  return toScreen(skyAlong(rayThrough(p, gridSize)));
};

// What a pixel renders otherwise: a march that starts where its tile stopped.
const March = ({ things, eye, start }: { things: Thing[]; eye: Vec3; start: number }) => {
  "use gpu";
  const { globalInvocationId, gridSize } = useCompute();
  const p = globalInvocationId + 0.5;
  const dir = rayThrough(p, gridSize);

  let t = start;
  let hit = 0;
  for (let i = 0; i < 96; i++) {
    const d = nearest(things, eye + dir * t);
    if (d < 0.0005 * t) {
      hit = 1;
      break;
    }
    t += d;
    if (t > FAR) {
      break;
    }
  }
  if (hit < 0.5) {
    return toScreen(skyAlong(dir));
  }
  return toScreen(shade(things, eye + dir * t, dir, t, gridSize.y));
};

// Runs once per tile. It marches one cone that contains every ray of the
// tile, and stops where one of them could hit something. Then it hands its
// pixels the rest of the program: where to start from, or just the sky.
const Tile = ({ tile, things, eye }: { tile: Vec2; things: Thing[]; eye: Vec3 }) => {
  "use gpu";
  // The pass runs once per tile: the picture is TILE times larger.
  const size = useCompute().gridSize * TILE;
  const dir = rayThrough((tile + 0.5) * TILE, size);
  // How fast the rays of one tile spread: at a distance t, none is further
  // than t * spread from the ray through the center of the tile.
  const spread = ((TILE / size.y) * 1.4143) / 1.5;
  let t = 0;
  for (let i = 0; i < 64; i++) {
    const d = nearest(things, eye + dir * t);
    const radius = t * spread;
    if (d < radius) {
      break;
    }
    t += d - radius;
    if (t > FAR) {
      return <Sky />;
    }
  }
  return <March things={things} eye={eye} start={t} />;
};

// The picture is rounded up to whole tiles.
export const render = ({ time, width, height }: RenderContext) => {
  const columns = Math.ceil(width / TILE);
  const rows = Math.ceil(height / TILE);
  const things: Thing[] = [
    {
      solid: sphere({ c: vec3(-1.2, 1 + 0.4 * Math.sin(time * 2), 0), r: 0.8 }),
      color: vec3(0.45, 0.04, 0.05),
    },
    {
      solid: box({ c: vec3(1.2, 0.65, 0.3), half: vec3(0.6, 0.6, 0.6) }),
      color: vec3(0.03, 0.15, 0.4),
    },
    {
      solid: sphere({ c: vec3(0.2 + Math.cos(time), 0.35, 1.6 + Math.sin(time)), r: 0.35 }),
      color: vec3(0.45, 0.28, 0.02),
    },
  ];
  const eye = vec3(0, 1.6, 5);
  // Pass one, per tile of 8 by 8 pixels.
  const cones = compute([columns, rows], (tile) => <Tile tile={tile} things={things} eye={eye} />);
  // Pass two, per pixel: render what its tile handed over.
  const image = compute([columns * TILE, rows * TILE], (p) => {
    "use gpu";
    return cones.at(p / TILE);
  });
  return {
    "What the pixels render": image,
    "Each tile: a march from where its cone stopped, or the sky": cones,
  };
};
