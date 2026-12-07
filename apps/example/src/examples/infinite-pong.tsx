// Forked from https://compute.toys/view/1586

import {
  abs,
  compute,
  f32,
  floor,
  fract,
  length,
  min,
  mix,
  mod,
  normalize,
  reflect,
  smoothstep,
  u32,
  vec2,
  vec3,
  vec4,
  type Grid,
  type Vec2,
  type Vec3,
  type Vec4,
} from "@wcandillon/retine";

// Infinite Pong: six balls on a board, a color each. A ball moves freely over
// the cells of its color. A cell of another color is a wall: the ball bounces
// off it, and the cell takes its color.
//
// In the original, the board is one buffer that every ball reads and writes as
// it moves, forty steps per frame. Here a pass only writes its own cell, so
// there is a pass for the balls and one for the board, and they agree without
// talking to each other:
//
// 1. Each ball plays its steps. What it needs of the board is the cells around
//    it, and whether each is its own: 25 cells, one bit each, in a number. The
//    cells it claims on its way are bits it sets.
// 2. Each cell of the board replays the steps of every ball that is near, and
//    goes to the last one that claimed it.
//
// A ball sees what the others claimed at the next frame, where the original
// leaves it to a race.

// --- Parameters (edit me) -----------------------------------------------------

/**
 * The size of the board, in cells. The original's is 48 by 27, for a wide
 * screen: the picture here is a square, with as many cells.
 */
const CELLS_X = 36;
const CELLS_Y = 36;
const PLAYERS = 6;
/** Whether the board starts with no color. Otherwise each player starts with a band of it. */
const START_EMPTY = true;
/** Steps per frame. */
const SPEED = 40;
/** How far a ball moves in a step, in cells. */
const STEP = 0.01;
/** Turns the colors around the wheel: from 0 to 1. */
const HUE_OFFSET = 0.083;
/** Another one, another game. */
const RANDOM_SEED = 320;

// --- The board ------------------------------------------------------------------

/** The radius of a ball, in cells. */
const RADIUS = 0.5;
/** The color of a cell that has none. */
const NOBODY = -1;
/** A ball knows the cells at most this far from the one it starts a pass in. */
const REACH = 2;
/** The side of that block of cells: 5, so 25 cells, in the 32 bits of a number. */
const BLOCK = 2 * REACH + 1;
/** The most steps a pass plays: a ball stays among the cells next to the one it started in. */
const MAX_STEPS = Math.ceil(1 / STEP) - 1;

/** Three random numbers between 0 and 1, from three whole numbers (PCG3D). */
const random = (a: u32, b: u32, c: u32) => {
  "use gpu";
  let x: u32 = a * 1664525 + 1013904223;
  let y: u32 = b * 1664525 + 1013904223;
  let z: u32 = c * 1664525 + 1013904223;
  x += y * z;
  y += z * x;
  z += x * y;
  x ^= x >> 16;
  y ^= y >> 16;
  z ^= z >> 16;
  x += y * z;
  y += z * x;
  z += x * y;
  return vec3(f32(x), f32(y), f32(z)) / 4294967295;
};

/** Where each ball starts, and where it goes: a position and a velocity, in cells. */
const serve = () =>
  compute([PLAYERS, 1], (cell) => {
    "use gpu";
    const player = u32(cell.x);
    const at = random(player, 0, u32(RANDOM_SEED));
    const towards = random(player, 0, u32(RANDOM_SEED + 1));
    const pos = vec2(
      ((cell.x + 0.5) * CELLS_X) / PLAYERS,
      at.y * (CELLS_Y - 1) + 0.5,
    );
    const vel = normalize(towards.xy * 2 - 1) * STEP;
    return vec4(pos.x, pos.y, vel.x, vel.y);
  });

/** The board before the first step: the player each cell belongs to. */
const empty = () =>
  compute([CELLS_X, CELLS_Y], (cell) => {
    "use gpu";
    return START_EMPTY ? NOBODY : floor((cell.x * PLAYERS) / CELLS_X);
  });

// --- A ball ---------------------------------------------------------------------

/** A ball, for the time of a pass. */
interface Ball {
  pos: Vec2;
  vel: Vec2;
  /** The first cell of the block of cells it knows. */
  corner: Vec2;
  /** One bit per cell of the block: set when the cell is its own. */
  own: u32;
  /** The cells it claimed in its last step. */
  claimed: u32;
}

/** The bit of a cell in the block of a ball: none when the cell is not in it. */
const bitOf = (ball: Ball, cell: Vec2): u32 => {
  "use gpu";
  const d = cell - ball.corner;
  if (d.x < 0 || d.y < 0 || d.x >= BLOCK || d.y >= BLOCK) {
    return 0;
  }
  return u32(1) << u32(d.x + d.y * BLOCK);
};

/** A ball as the last frame left it, with what the board says of the cells around it. */
const enter = (balls: Grid<Vec4>, board: Grid<number>, player: number): Ball => {
  "use gpu";
  const state = balls.at(vec2(player, 0));
  const corner = floor(state.xy) - REACH;
  let own: u32 = 0;
  for (let j = 0; j < BLOCK; j++) {
    for (let i = 0; i < BLOCK; i++) {
      if (board.at(corner + vec2(i, j)) === player) {
        own |= u32(1) << u32(i + j * BLOCK);
      }
    }
  }
  return { pos: state.xy, vel: state.zw, corner, own, claimed: 0 };
};

/** Whether a cell is not the ball's own. */
const foreign = (ball: Ball, cell: Vec2) => {
  "use gpu";
  return (ball.own & bitOf(ball, cell)) === 0;
};

/** The cell is the ball's own from now on. */
const claim = (ball: Ball, cell: Vec2) => {
  "use gpu";
  const bit = bitOf(ball, cell);
  ball.own |= bit;
  ball.claimed |= bit;
};

/** The edges of the board send the ball back. */
const edges = (ball: Ball) => {
  "use gpu";
  if (ball.pos.x + RADIUS > CELLS_X) {
    ball.vel.x *= -1;
    ball.pos.x -= 2 * (ball.pos.x + RADIUS - CELLS_X);
  }
  if (ball.pos.x - RADIUS < 0) {
    ball.vel.x *= -1;
    ball.pos.x -= 2 * (ball.pos.x - RADIUS);
  }
  if (ball.pos.y + RADIUS > CELLS_Y) {
    ball.vel.y *= -1;
    ball.pos.y -= 2 * (ball.pos.y + RADIUS - CELLS_Y);
  }
  if (ball.pos.y - RADIUS < 0) {
    ball.vel.y *= -1;
    ball.pos.y -= 2 * (ball.pos.y - RADIUS);
  }
};

/**
 * The ball touches the corner of a cell across from its own: `at` is that
 * corner, in its own cell. It takes the cell and bounces off the corner.
 */
const corner = (ball: Ball, cell: Vec2, at: Vec2) => {
  "use gpu";
  const away = fract(ball.pos) - at;
  if (length(away) < RADIUS && foreign(ball, cell)) {
    claim(ball, cell);
    ball.vel = reflect(ball.vel, normalize(away));
  }
};

/** The ball takes the cells it touches that are not its own, and bounces off them. */
const collide = (ball: Ball) => {
  "use gpu";
  const cell = floor(ball.pos);
  claim(ball, cell);
  // Mirrored, so that the ball moves to the right and up: only the cells
  // ahead of it are in its way.
  const ahead = vec2(ball.vel.x < 0 ? -1 : 1, ball.vel.y < 0 ? -1 : 1);
  ball.pos *= ahead;
  ball.vel *= ahead;
  const above = cell + vec2(0, ahead.y);
  if (fract(ball.pos.y) > 1 - RADIUS && foreign(ball, above)) {
    claim(ball, above);
    ball.pos.y -= 2 * fract(ball.pos.y + RADIUS);
    ball.vel.y *= -1;
  }
  const beside = cell + vec2(ahead.x, 0);
  if (fract(ball.pos.x) > 1 - RADIUS && foreign(ball, beside)) {
    claim(ball, beside);
    ball.pos.x -= 2 * fract(ball.pos.x + RADIUS);
    ball.vel.x *= -1;
  }
  corner(ball, cell + ahead, vec2(1, 1));
  corner(ball, cell + vec2(-ahead.x, ahead.y), vec2(0, 1));
  corner(ball, cell + vec2(ahead.x, -ahead.y), vec2(1, 0));
  ball.pos *= ahead;
  ball.vel *= ahead;
};

/** One step of a ball. */
const move = (ball: Ball) => {
  "use gpu";
  ball.claimed = 0;
  ball.pos += ball.vel;
  edges(ball);
  collide(ball);
};

// --- The passes -----------------------------------------------------------------

/** 1. Every ball, `steps` steps later. */
const play = (balls: Grid<Vec4>, board: Grid<number>, steps: number) =>
  compute([PLAYERS, 1], (cell) => {
    "use gpu";
    const ball = enter(balls, board, cell.x);
    for (let step = 0; step < steps; step++) {
      move(ball);
    }
    return vec4(ball.pos.x, ball.pos.y, ball.vel.x, ball.vel.y);
  });

/**
 * 2. The board, `steps` steps later: a cell goes to the ball that claimed it
 * last. When two did on the same step, the one of the last player has it.
 */
const paint = (balls: Grid<Vec4>, board: Grid<number>, steps: number) =>
  compute([CELLS_X, CELLS_Y], (cell) => {
    "use gpu";
    let owner = board.at(cell);
    let last = -1;
    for (let player = 0; player < PLAYERS; player++) {
      const ball = enter(balls, board, player);
      const bit = bitOf(ball, cell);
      // Too far from this ball: it cannot claim the cell in this pass.
      if (bit === 0) {
        continue;
      }
      for (let step = 0; step < steps; step++) {
        move(ball);
        if ((ball.claimed & bit) !== 0 && step >= last) {
          owner = player;
          last = step;
        }
      }
    }
    return owner;
  });

// --- The picture ----------------------------------------------------------------

/** A color from its hue, saturation and value, with smooth edges between the hues. */
const hsv = (c: Vec3) => {
  "use gpu";
  const rgb = abs(mod(vec3(0, 4, 2) + c.x * 6, 6) - 3) - 1;
  return mix(vec3(1), smoothstep(0, 1, rgb), c.y) * c.z;
};

/** The color of a player: gray for nobody. */
const colorOf = (player: number) => {
  "use gpu";
  if (player < 0) {
    return vec3(0.5);
  }
  // Past eight players, neighbors get hues that are far apart.
  const waves = floor(PLAYERS / 8) + 1;
  const hue = mod(player, waves) / waves + floor(player / waves) / PLAYERS;
  return hsv(vec3(HUE_OFFSET + hue, 0.6, 0.8));
};

/**
 * The board, as large as it fits in the picture, and the balls over it. The
 * original turns its colors to linear light for its screen; this picture is
 * drawn as it is, so they are left as they are.
 */
const draw = (balls: Grid<Vec4>, board: Grid<number>, size: number) =>
  compute([size, size], (pixel) => {
    "use gpu";
    const cells = vec2(CELLS_X, CELLS_Y);
    // The side of a cell, in pixels.
    const side = min(size / CELLS_X, size / CELLS_Y);
    const at = pixel - (vec2(size) - cells * side) / 2;
    const cell = floor(at / side);
    if (cell.x < 0 || cell.y < 0 || cell.x >= CELLS_X || cell.y >= CELLS_Y) {
      return vec4(0, 0, 0, 1);
    }
    let col = colorOf(board.at(cell));
    // Darker on the pixels at the edge of a cell.
    const before = floor((at - 1) / side);
    const after = floor((at + 1) / side);
    if (
      before.x !== cell.x ||
      before.y !== cell.y ||
      after.x !== cell.x ||
      after.y !== cell.y
    ) {
      col *= 0.8;
    }
    for (let player = 0; player < PLAYERS; player++) {
      const tint = colorOf(player);
      const d = length(at + 0.5 - balls.at(vec2(player, 0)).xy * side);
      const r = side / 2 - 0.5;
      // A disc, darker than its cells, and a ring around it, darker still.
      col = mix(tint * 0.8, col, smoothstep(-0.1, 0.1, d - r));
      col = mix(tint * 0.4, col, smoothstep(-0.5, 0.5, abs(d - r) - 1));
    }
    return vec4(col, 1);
  });

// --- The CPU --------------------------------------------------------------------

// The balls and the board stay on the GPU, from one frame to the next.
let balls: Grid<Vec4> | undefined;
let board: Grid<number> | undefined;

export const render = (_time?: number, _mouse?: unknown, size = 256) => {
  if (!balls || !board) {
    balls = serve();
    board = empty();
  }
  // A pass plays fewer steps than a ball takes to cross a cell.
  for (let left = SPEED; left > 0; left -= MAX_STEPS) {
    const steps = Math.min(left, MAX_STEPS);
    const moved = play(balls, board, steps);
    board = paint(balls, board, steps);
    balls = moved;
  }
  return draw(balls, board, size);
};
