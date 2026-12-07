import {
  clamp,
  color,
  compute,
  floor,
  max,
  min,
  u32,
  vec2,
  vec4,
  type Color,
  type RenderContext,
  type Tuple,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

import {
  capsule,
  circle,
  fill,
  fold,
  next,
  onCard,
  petal,
  place,
  smoothUnion,
  TAU,
  type Card,
  type Petal,
} from "./flowers";

// Wildflowers: flowers no one drew. A flower is a stack of layers: a ring of
// petals, a scalloped heart, a star, stamens, a dot. A layer is a closure, and
// the CPU picks them, their sizes and their colors from a seed: every flower
// is new data, never new code. The GPU calls whatever layers a card holds.
//
// Every few seconds, a card gets a new flower. Press a card to plant one.

// --- Parameters (edit me) -----------------------------------------------------

/** The cards: a grid of COLUMNS × ROWS. */
const COLUMNS = 4;
const ROWS = 2;
/** A new flower on one of the cards every this many seconds. */
const PERIOD = 4;
/** How long a flower takes to wilt, then to bloom, in seconds. */
const WILT = 0.6;
const BLOOM = 1.8;
/** How fast the flowers turn, in turns per second. */
const SPIN = 0.01;

const PAPER: Color = "#efeee8";

/** Colors that go together: a ground, and the flower on it. */
interface Family {
  ground: Color;
  petal: Color;
  /** Where two petals overlap. */
  deep: Color;
  middle: Color;
  heart: Color;
  detail: Color;
  center: Color;
}

const FAMILIES: Family[] = [
  { ground: "#0a5cff", petal: "#ff68d9", deep: "#ff3399", middle: "#ff3399", heart: "#ffc200", detail: "#ff9300", center: "#ff6a00" },
  { ground: "#ff68d9", petal: "#f01f25", deep: "#b40709", middle: "#ff9300", heart: "#ffc200", detail: "#f01f25", center: "#b40709" },
  { ground: "#ffc200", petal: "#0a5cff", deep: "#0d4fdc", middle: "#3893ff", heart: "#72bcfa", detail: "#0d4fdc", center: "#0d4fdc" },
  { ground: "#008856", petal: "#ff6a00", deep: "#ff6a00", middle: "#ff9300", heart: "#ffc200", detail: "#ff6a00", center: "#ff6a00" },
  { ground: "#72bcfa", petal: "#fffaf2", deep: "#ff9ad5", middle: "#ff9ad5", heart: "#ffc200", detail: "#ff9300", center: "#ff6a00" },
];

// --- Layers -------------------------------------------------------------------

/** A layer paints over `dst`, at `p` in the frame of its flower: 1 is its edge. */
type Layer = (dst: Vec3, p: Vec2, px: number) => Vec3;

/** A ring of petals, darker where two overlap. */
const petals =
  ({ count, turn, shape, ink, deep }: { count: number; turn: number; shape: Petal; ink: Vec4; deep: Vec4 }): Layer =>
  (dst, p, px) => {
    "use gpu";
    const own = fold(p, count, turn);
    const a = petal(own, shape);
    const b = petal(next(own, count), shape);
    return fill(fill(dst, min(a, b), px, ink.xyz), max(a, b), px, deep.xyz);
  };

/** Round petals: a ring of discs around a disc that fills it, darker where two overlap. */
const lobes =
  ({ count, at, radius, ink, deep }: { count: number; at: number; radius: number; ink: Vec4; deep: Vec4 }): Layer =>
  (dst, p, px) => {
    "use gpu";
    const own = fold(p, count, 0);
    const a = circle(own, vec2(0, at), radius);
    const b = circle(next(own, count), vec2(0, at), radius);
    const ring = min(min(a, b), circle(p, vec2(0), at));
    return fill(fill(dst, ring, px, ink.xyz), max(a, b), px, deep.xyz);
  };

/** A disc of radius `at`, with a ring of lobes on its edge. */
const scallop =
  ({ count, turn, at, radius, ink }: { count: number; turn: number; at: number; radius: number; ink: Vec4 }): Layer =>
  (dst, p, px) => {
    "use gpu";
    return fill(dst, min(circle(p, vec2(0), at), circle(fold(p, count, turn), vec2(0, at), radius)), px, ink.xyz);
  };

/** Thin lenses through the center, each webbed to the next. */
const star =
  ({ rays, ray, web, ink }: { rays: number; ray: Petal; web: number; ink: Vec4 }): Layer =>
  (dst, p, px) => {
    "use gpu";
    const own = fold(p, rays, 0.5);
    return fill(dst, smoothUnion(petal(own, ray), petal(next(own, rays), ray), web), px, ink.xyz);
  };

/** Thin stems, each swelling into a disc at its end. */
const stamens =
  ({ count, length, tip, ink }: { count: number; length: number; tip: number; ink: Vec4 }): Layer =>
  (dst, p, px) => {
    "use gpu";
    const own = fold(p, count, 0.5);
    const stem = capsule(own, vec2(0), vec2(0, length), 0.4 * tip);
    return fill(dst, smoothUnion(stem, circle(own, vec2(0, length), tip), 1.5 * tip), px, ink.xyz);
  };

/** A ring of small discs. */
const seeds =
  ({ count, at, radius, ink }: { count: number; at: number; radius: number; ink: Vec4 }): Layer =>
  (dst, p, px) => {
    "use gpu";
    return fill(dst, circle(fold(p, count, 0.5), vec2(0, at), radius), px, ink.xyz);
  };

const disc =
  ({ radius, ink }: { radius: number; ink: Vec4 }): Layer =>
  (dst, p, px) => {
    "use gpu";
    return fill(dst, circle(p, vec2(0), radius), px, ink.xyz);
  };

/** No layer: a flower with fewer layers fills its others with this. */
const nothing = (): Layer => (dst) => {
  "use gpu";
  return dst;
};

// --- Sowing: a flower from a seed, on the CPU ---------------------------------

/** Numbers from 0 to 1 that look random, the same ones for the same seed. */
const randoms = (seed: number) => {
  let a = Math.imul(seed + 1, 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

interface Flower {
  ground: Vec4;
  /** From the back to the front. */
  layers: Tuple<Layer, 5>;
  /** 1 or -1: which way it turns. */
  spin: number;
}

/** The flowers sown so far, by seed: a frame asks for the same ones again. */
const sown = new Map<number, Flower>();

const sow = (seed: number): Flower => {
  let flower = sown.get(seed);
  if (!flower) {
    flower = grow(seed);
    sown.set(seed, flower);
  }
  return flower;
};

const grow = (seed: number): Flower => {
  const random = randoms(seed);
  const between = (low: number, high: number) => low + (high - low) * random();
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
  const family = pick(FAMILIES);
  const ink = (name: keyof Family) => color(family[name]);
  const count = pick([5, 6, 6, 7, 8, 8, 9, 10, 12]);
  const spread = Math.sin(Math.PI / count);

  // The petals: pointed, round, or a scalloped disc. They reach 1.
  let back: Layer;
  const form = random();
  if (form < 0.5) {
    const point = pick([0, 0.03, 0.06]);
    const at = between(0.5, 0.62);
    back = petals({
      count,
      turn: 0,
      shape: {
        at,
        halfWidth: Math.min(at * spread * between(1.1, 1.6), 0.3),
        halfLength: 1 - at - point,
        soft: pick([0, 0, 0.03]),
        point,
      },
      ink: ink("petal"),
      deep: ink("deep"),
    });
  } else if (form < 0.8) {
    // Discs that touch their neighbors, or a little more, and reach 1.
    const radius = spread / (1 + spread);
    const more = between(1, 1.12);
    back = lobes({ count, at: 1 - more * radius, radius: more * radius, ink: ink("petal"), deep: ink("deep") });
  } else {
    back = scallop({ count: 2 * count, turn: 0, at: 0.8, radius: 0.2, ink: ink("petal") });
  }

  // Sometimes a second ring, turned half a petal when it has as many.
  let middle = nothing();
  if (random() < 0.6) {
    const twice = count <= 8 && random() < 0.4;
    const inner = twice ? 2 * count : count;
    const at = between(0.36, 0.44);
    middle = petals({
      count: inner,
      turn: twice ? 0 : 0.5,
      shape: {
        at,
        halfWidth: Math.min(at * Math.sin(Math.PI / inner) * between(1.1, 1.5), 0.22),
        halfLength: between(0.2, 0.28),
        soft: 0.02,
        point: pick([0, 0.03]),
      },
      ink: ink("middle"),
      deep: ink("middle"),
    });
  }

  // A heart, scalloped or round, and something on it.
  const heart = between(0.22, 0.32);
  const disk =
    random() < 0.55
      ? scallop({ count: pick([8, 10, 12, 16]), turn: 0.5, at: 0.7 * heart, radius: 0.3 * heart, ink: ink("heart") })
      : disc({ radius: 0.9 * heart, ink: ink("heart") });
  const ray: Petal = { at: 0, halfWidth: 0.03, halfLength: 0.85 * heart, soft: 0, point: 0 };
  const details = [
    star({ rays: pick([6, 8, 12]), ray, web: 0.05, ink: ink("detail") }),
    stamens({ count: pick([6, 8]), length: 0.75 * heart, tip: 0.04, ink: ink("detail") }),
    seeds({ count: pick([8, 10, 12]), at: 0.55 * heart, radius: 0.025, ink: ink("detail") }),
    nothing(),
  ];
  const detail = pick(details);
  const center = random() < 0.7 ? disc({ radius: between(0.05, 0.08), ink: ink("center") }) : nothing();

  return {
    ground: ink("ground"),
    layers: [back, middle, disk, detail, center],
    spin: random() < 0.5 ? 1 : -1,
  };
};

// --- The cards ----------------------------------------------------------------

const BORDER = 60;
const GUTTER = 30;

/** The side of a card, in units of the scene: the grid fills the picture. */
const sideOf = (width: number) =>
  Math.min((width - 2 * BORDER - (COLUMNS - 1) * GUTTER) / COLUMNS, (1080 - 2 * BORDER - (ROWS - 1) * GUTTER) / ROWS);

/** The card under `p`, in units of the scene, of the grid around `middle`. */
const plotAt = (p: Vec2, middle: Vec2, side: number): Card => {
  "use gpu";
  const pitch = side + GUTTER;
  const corner = middle - 0.5 * vec2(COLUMNS * pitch - GUTTER, ROWS * pitch - GUTTER);
  const cell = clamp(floor((p - corner + 0.5 * GUTTER) / pitch), vec2(0), vec2(COLUMNS - 1, ROWS - 1));
  return { index: cell.x + COLUMNS * cell.y, center: corner + cell * pitch + 0.5 * side, spin: 1 };
};

/** What a card shows: a flower, how far it has bloomed, and its ground. */
interface Bed {
  flower: Flower;
  bloom: number;
  ground: Vec4;
}

// --- The CPU ------------------------------------------------------------------

/** Each card: the seed of its flower, the one before, and when it was planted. */
let plots: { seed: number; before: number; planted: number }[] = [];
let planted = 0;
let wasDown = false;
let last = Infinity;

const plant = (card: number, time: number) => {
  plots[card] = { seed: planted++, before: plots[card].seed, planted: time };
};

export const render = ({ time, mouse, width, height, scale }: RenderContext) => {
  const cards = COLUMNS * ROWS;
  const side = sideOf(width / scale);
  const middle = vec2(width / (2 * scale), height / (2 * scale));
  // Started again: every card in bloom.
  if (time < last) {
    plots = Array.from({ length: cards }, (_, i) => ({ seed: i, before: i, planted: -BLOOM - WILT }));
    planted = cards;
  }
  // Every PERIOD, the card that has bloomed the longest gets a new flower.
  for (let due = Math.floor(last / PERIOD) + 1; Number.isFinite(last) && due <= time / PERIOD; due++) {
    const oldest = plots.reduce((a, plot, i) => (plot.planted < plots[a].planted ? i : a), 0);
    plant(oldest, due * PERIOD);
  }
  last = time;
  // A press plants a flower on the card under it.
  if (mouse.down && !wasDown) {
    const left = middle.x - 0.5 * (COLUMNS * (side + GUTTER) - GUTTER);
    const top = middle.y - 0.5 * (ROWS * (side + GUTTER) - GUTTER);
    const column = Math.floor((mouse.x - left + 0.5 * GUTTER) / (side + GUTTER));
    const row = Math.floor((mouse.y - top + 0.5 * GUTTER) / (side + GUTTER));
    if (column >= 0 && column < COLUMNS && row >= 0 && row < ROWS) {
      plant(column + COLUMNS * row, time);
    }
  }
  wasDown = mouse.down;

  // The old flower wilts, then the new one blooms, and the ground changes between.
  const beds: Bed[] = plots.map(({ seed, before, planted: at }) => {
    const age = time - at;
    const flower = sow(age < WILT ? before : seed);
    const t = Math.min(Math.max((age - WILT) / BLOOM, 0), 1);
    // Gently in and out: it slows down as it closes, and as it opens, just a little past, then back.
    const bloom = age < WILT ? (1 - age / WILT) ** 2 : 1 + 1.6 * (t - 1) ** 3 + 0.6 * (t - 1) ** 2;
    const from = sow(before).ground;
    const to = sow(seed).ground;
    const k = Math.min(Math.max(age / WILT, 0), 1);
    const ground = vec4(
      from.x + (to.x - from.x) * k,
      from.y + (to.y - from.y) * k,
      from.z + (to.z - from.z) * k,
      1,
    );
    return { flower, bloom, ground };
  });
  const paper = color(PAPER);

  return compute([width, height], (pixel) => {
    "use gpu";
    // In units of the scene.
    const p = pixel / scale;
    const card = plotAt(p, middle, side);
    const { flower, bloom, ground } = beds[u32(card.index)];
    // A flower reaches 1 from its center at `size` units.
    const size = max(0.4 * side * bloom, 1e-3);
    const q = place(p, card.center, size, TAU * SPIN * time * flower.spin);
    let dst = ground.xyz;
    if (bloom > 0.001) {
      for (const layer of flower.layers) {
        dst = layer(dst, q, size * scale);
      }
    }
    return onCard(paper.xyz, dst, p, card, side, scale);
  });
};
