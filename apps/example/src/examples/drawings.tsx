// Hello World's drawings, for the examples that come after it: a drawing is a
// shape and a shade, two closures made on the CPU, and `Drawings` draws a
// list of them in the cell it is rendered in. Meadow, Bouquet and Focus draw
// with these, each with flowers of its own, and tile the picture: `touches`
// is the question a tile asks a shape.
//
// The compiler keeps what a program uses: a closure that no code of the
// program makes is not a kind of its type.

import { length, mix, saturate, useCompute, type Vec2, type Vec4 } from "@wcandillon/retine";

// --- Drawings -----------------------------------------------------------------

/**
 * A shape is a function of a position that returns a distance: negative
 * inside. It never changes faster than the position moves: a circle, a lens,
 * their unions and intersections, the smooth ones too, a fold, a turn and a
 * scale all keep that promise, and the tiles rely on it.
 */
export type Shape = (p: Vec2) => number;
/** A shade is a function of a position that returns a color. */
export type Shade = (p: Vec2) => Vec4;

export interface Drawing {
  shape: Shape;
  shade: Shade;
}

export const disc = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

/** From `inner` at `c` to `outer` at `r` from it. */
export const radial = ({ c, r, inner, outer }: { c: Vec2; r: number; inner: Vec4; outer: Vec4 }): Shade => (p) => {
  "use gpu";
  return mix(inner, outer, saturate(length(p - c) / r));
};

export const solid = ({ color }: { color: Vec4 }): Shade => () => {
  "use gpu";
  return color;
};

/**
 * Draws `drawings` over `ground`, back to front. The scene is in units of a
 * 1080p picture: `scale` turns them into pixels, and the edge of a shape is
 * one pixel wide.
 */
export const Drawings = ({ drawings, ground, scale }: { drawings: Drawing[]; ground: Vec4; scale: number }) => {
  "use gpu";
  const { globalInvocationId } = useCompute();
  const p = globalInvocationId + 0.5;
  const q = p / scale;
  let dst = ground;
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(q), saturate(0.5 - shape(q) * scale));
  }
  return dst;
};

// --- Tiles --------------------------------------------------------------------

/** A tile is 16 by 16 pixels. */
export const TILE = 16;

/** From the center of a tile to its corners, and half a pixel more for the edge, in pixels. */
export const REACH = TILE * 0.7072 + 0.5;

/** Can this shape reach this tile? Its distance at the center of the tile says so. */
export const touches = (shape: Shape, tile: Vec2, scale: number) => {
  "use gpu";
  return shape(((tile + 0.5) * TILE) / scale) * scale < REACH;
};
