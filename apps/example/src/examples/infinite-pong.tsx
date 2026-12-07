// Forked from https://compute.toys/view/1586
//
// Infinite Pong, by Draradech. Six balls bounce around a board of 48 by 27
// cells. A ball paints the cells it touches in its color, and bounces off any
// cell that is not its own: each one carves its territory out of the others'.
//
// The original moves each ball on the GPU, one thread per ball, and the ball
// writes the cells it claims straight into the board. A Rétine pass only
// writes its own cell, so each step of the game is two passes: one per ball,
// which moves it and says which cells it claims, then one per cell of the
// board, which takes the color of a ball that claimed it. The picture is a
// third pass, once per pixel.

import {
  abs,
  compute,
  dot,
  floor,
  fract,
  length,
  min,
  mix,
  mod,
  normalize,
  smoothstep,
  vec2,
  vec3,
  vec4,
  type Grid,
  type RenderContext,
  type Vec2,
  type Vec3,
} from "@wcandillon/retine";

// --- Parameters (edit me): the sliders of the original ------------------------

/** The board, in cells. */
const COLUMNS = 48;
const ROWS = 27;
const BALLS = 6;
/** Steps of the game per frame, and how far a ball goes in a step, in cells. */
const STEPS = 8;
const SPEED = 0.05;
/** Where the hues of the balls start, around the wheel: 0 to 1. */
const HUE = 0.083;
/** Where the balls start, and where they head. */
const SEED = 320;

/** A cell no ball has painted yet. */
const NOBODY = -1;

// --- A step of the game -------------------------------------------------------

/**
 * A ball after a step: where it is, where it heads, and the cells it claimed
 * during the step. A cell it did not claim is (-1, -1).
 */
interface Ball {
  pos: Vec2;
  vel: Vec2;
  /** The cell it is on. */
  own: Vec2;
  /** The next cell along y, along x, and the three corners it can touch. */
  nextY: Vec2;
  nextX: Vec2;
  nextXY: Vec2;
  backX: Vec2;
  backY: Vec2;
}

const NONE = vec2(-1, -1);

/** A ball reflected off the walls of the board. */
const walls = (pos: Vec2, vel: Vec2) => {
  "use gpu";
  const r = 0.5;
  let p = pos;
  let v = vel;
  if (p.x + r > COLUMNS) {
    v.x *= -1;
    p.x -= 2 * (p.x + r - COLUMNS);
  }
  if (p.x - r < 0) {
    v.x *= -1;
    p.x -= 2 * (p.x - r);
  }
  if (p.y + r > ROWS) {
    v.y *= -1;
    p.y -= 2 * (p.y + r - ROWS);
  }
  if (p.y - r < 0) {
    v.y *= -1;
    p.y -= 2 * (p.y - r);
  }
  return vec4(p.x, p.y, v.x, v.y);
};

/**
 * One step of the ball `me`: it moves, bounces off the walls, then off the
 * cells around it that are not its own, claiming each one it bounces off.
 * The board is the one before the step.
 */
const step = (ball: Ball, board: Grid<number>, me: number): Ball => {
  "use gpu";
  const r = 0.5;
  const r1 = 1 - r;
  const moved = walls(ball.pos + ball.vel, ball.vel);
  let pos = moved.xy;
  let vel = moved.zw;
  const cell = floor(pos);
  let nextY = NONE;
  let nextX = NONE;
  let nextXY = NONE;
  let backX = NONE;
  let backY = NONE;

  // The ball heads up and right in its own frame: the cells ahead of it are
  // at +delta.
  let delta = vec2(1, 1);
  const flipX = vel.x < 0;
  if (flipX) {
    delta.x = -1;
    pos.x *= -1;
    vel.x *= -1;
  }
  const flipY = vel.y < 0;
  if (flipY) {
    delta.y = -1;
    pos.y *= -1;
    vel.y *= -1;
  }
  if (fract(pos.y) > r1 && board.at(cell + vec2(0, delta.y)) !== me) {
    nextY = cell + vec2(0, delta.y);
    pos.y -= 2 * fract(pos.y + r);
    vel.y *= -1;
  }
  if (fract(pos.x) > r1 && board.at(cell + vec2(delta.x, 0)) !== me) {
    nextX = cell + vec2(delta.x, 0);
    pos.x -= 2 * fract(pos.x + r);
    vel.x *= -1;
  }
  // The corners: a ball that reaches one bounces off it like off a post.
  const f = fract(pos);
  if (f.x > r1 && f.y > r1 && board.at(cell + delta) !== me && length(vec2(1, 1) - f) < r) {
    nextXY = cell + delta;
    const normal = normalize(f - vec2(1, 1));
    vel -= 2 * dot(vel, normal) * normal;
  }
  if (f.x < r && f.y > r1 && board.at(cell + vec2(-delta.x, delta.y)) !== me && length(vec2(0, 1) - f) < r) {
    backX = cell + vec2(-delta.x, delta.y);
    const normal = normalize(f - vec2(0, 1));
    vel -= 2 * dot(vel, normal) * normal;
  }
  if (f.x > r1 && f.y < r && board.at(cell + vec2(delta.x, -delta.y)) !== me && length(vec2(1, 0) - f) < r) {
    backY = cell + vec2(delta.x, -delta.y);
    const normal = normalize(f - vec2(1, 0));
    vel -= 2 * dot(vel, normal) * normal;
  }
  if (flipX) {
    pos.x *= -1;
    vel.x *= -1;
  }
  if (flipY) {
    pos.y *= -1;
    vel.y *= -1;
  }
  return { pos, vel, own: cell, nextY, nextX, nextXY, backX, backY };
};

/** Whether `ball` claimed `cell` during its last step. */
const claimed = (ball: Ball, cell: Vec2) => {
  "use gpu";
  return (
    length(ball.own - cell) < 0.5 ||
    length(ball.nextY - cell) < 0.5 ||
    length(ball.nextX - cell) < 0.5 ||
    length(ball.nextXY - cell) < 0.5 ||
    length(ball.backX - cell) < 0.5 ||
    length(ball.backY - cell) < 0.5
  );
};

/** Every ball takes a step. */
const move = (balls: Grid<Ball>, board: Grid<number>) =>
  compute([BALLS, 1], (i) => {
    "use gpu";
    return step(balls.at(i), board, i.x);
  });

/** Every cell takes the color of a ball that claimed it. */
const paint = (board: Grid<number>, balls: Grid<Ball>) =>
  compute([COLUMNS, ROWS], (cell) => {
    "use gpu";
    let owner = board.at(cell);
    for (let i = 0; i < BALLS; i++) {
      if (claimed(balls.at(vec2(i, 0)), cell)) {
        owner = i;
      }
    }
    return owner;
  });

// --- The picture --------------------------------------------------------------

/** A smooth hue, saturation and value to RGB. */
const hsv = (c: Vec3) => {
  "use gpu";
  const rgb = smoothstep(vec3(0), vec3(1), abs(mod(c.x * 6 + vec3(0, 4, 2), vec3(6)) - 3) - 1);
  return c.z * mix(vec3(1), rgb, c.y);
};

const colorOf = (owner: number) => {
  "use gpu";
  if (owner < 0) {
    return vec3(0.5);
  }
  return hsv(vec3(HUE + owner / BALLS, 0.6, 0.8));
};

const show = (board: Grid<number>, balls: Grid<Ball>, width: number, height: number) =>
  compute([width, height], (pixel) => {
    "use gpu";
    const cells = vec2(COLUMNS, ROWS);
    // The board, as large as it fits, in the middle.
    const screen = vec2(width, height);
    const size = floor(min(screen, vec2(height * COLUMNS / ROWS, width * ROWS / COLUMNS)));
    const off = floor((screen - size) / 2);
    const mid = pixel - off;
    if (mid.x < 0 || mid.y < 0 || mid.x >= size.x || mid.y >= size.y) {
      return vec4(0, 0, 0, 1);
    }
    const c = floor((mid * cells) / size);
    const before = floor(((mid - 1) * cells) / size);
    const after = floor(((mid + 1) * cells) / size);
    let col = colorOf(board.at(c));
    // A darker line between cells.
    if (length(before - c) > 0 || length(after - c) > 0) {
      col *= 0.8;
    }
    const r = size.x / COLUMNS / 2 - 0.5;
    for (let i = 0; i < BALLS; i++) {
      const own = colorOf(i);
      const d = length(mid + 0.5 - (balls.at(vec2(i, 0)).pos * size) / cells);
      col = mix(own * 0.8, col, smoothstep(-0.1, 0.1, d - r));
      col = mix(own * 0.4, col, smoothstep(-0.5, 0.5, abs(d - r) - 1));
    }
    // compute.toys shows its screen in sRGB, and the original raised the
    // color to 2.2 to undo it: the playground shows the color as it is.
    return vec4(col, 1);
  });

// --- The CPU ------------------------------------------------------------------

/** The random numbers of the original, PCG 3D, on the CPU. */
const pcg3d = (x: number, y: number, z: number) => {
  let v = [x, y, z].map((c) => (Math.imul(c, 1664525) + 1013904223) >>> 0);
  const mixAll = () => {
    v[0] = (v[0] + Math.imul(v[1], v[2])) >>> 0;
    v[1] = (v[1] + Math.imul(v[2], v[0])) >>> 0;
    v[2] = (v[2] + Math.imul(v[0], v[1])) >>> 0;
  };
  mixAll();
  v = v.map((c) => (c ^ (c >>> 16)) >>> 0);
  mixAll();
  return v.map((c) => c / 0xffffffff);
};

/** Where the balls start: one in each sixth of the board, heading anywhere. */
const start = () =>
  Array.from({ length: BALLS }, (_, i) => {
    const [, y] = pcg3d(i, 0, SEED);
    const [dx, dy] = pcg3d(i, 0, SEED + 1).map((c) => c * 2 - 1);
    const n = Math.hypot(dx, dy);
    return vec4((i + 0.5) * (COLUMNS / BALLS), y * (ROWS - 1) + 0.5, (dx / n) * SPEED, (dy / n) * SPEED);
  });

let balls: Grid<Ball> | undefined;
let board: Grid<number> | undefined;

export const render = ({ frame, width, height }: RenderContext) => {
  if (frame === 0 || !balls || !board) {
    const starts = start();
    balls = compute([BALLS, 1], (i) => {
      "use gpu";
      const s = starts[i.x];
      return { pos: s.xy, vel: s.zw, own: NONE, nextY: NONE, nextX: NONE, nextXY: NONE, backX: NONE, backY: NONE };
    });
    board = compute([COLUMNS, ROWS], () => {
      "use gpu";
      return NOBODY;
    });
  }
  for (let i = 0; i < STEPS; i++) {
    balls = move(balls, board);
    board = paint(board, balls);
  }
  return show(board, balls, width, height);
};
