// Colors by name, for the CPU: `color("cyan")` is `vec4(0, 1, 1, 1)`. A string
// has no place on the GPU, so a name is turned into a vector before it crosses:
// what a closure captures is the vector.

import { vec4, type Vec4 } from "./language";

// A few of CSS's named colors, as hex.
const NAMED = {
  black: "000000",
  white: "ffffff",
  gray: "808080",
  silver: "c0c0c0",
  red: "ff0000",
  crimson: "dc143c",
  coral: "ff7f50",
  orange: "ffa500",
  gold: "ffd700",
  yellow: "ffff00",
  lime: "00ff00",
  green: "008000",
  teal: "008080",
  turquoise: "40e0d0",
  cyan: "00ffff",
  blue: "0000ff",
  navy: "000080",
  indigo: "4b0082",
  purple: "800080",
  violet: "ee82ee",
  magenta: "ff00ff",
  pink: "ffc0cb",
  brown: "a52a2a",
} as const;

export type ColorName = keyof typeof NAMED;

/** A name, or hex: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. */
export type Color = ColorName | `#${string}`;

const HEX = /^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** A color as a vector: red, green, blue and alpha, from 0 to 1. */
export const color = (value: Color): Vec4 => {
  const hex = value.startsWith("#")
    ? value.slice(1)
    : NAMED[value as ColorName];
  if (hex === undefined || !HEX.test(hex)) {
    throw new Error(`not a color: ${value}`);
  }
  const digits =
    hex.length <= 4 ? [...hex].map((d) => d + d) : hex.match(/../g)!;
  const [r, g, b, a = 255] = digits.map((d) => parseInt(d, 16));
  return vec4(r / 255, g / 255, b / 255, a / 255);
};

/**
 * Colors as vectors. Given a tuple, it returns a tuple of the same length:
 * `colors(["cyan", "magenta", "yellow"])` is a `[Vec4, Vec4, Vec4]`, which a
 * closure can capture. An array could not be.
 */
export const colors = <const T extends readonly Color[]>(values: T) =>
  values.map(color) as { -readonly [K in keyof T]: Vec4 };
