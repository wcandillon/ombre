// The language: what a program imports. The compiler turns a call to `mix`
// into WGSL's, and a call to `compute` into a pass. On the CPU, the
// constructors and WGSL's functions compute what they do on the GPU; what only
// a pass can do, `compute` and `useCompute`, throws.

// Declares the symbols operators are overloaded with (Symbol.operatorPlus...).
// The bundled declarations drop this import: tsup.config.ts adds it back.
import type {} from "tsover-runtime";

import type { JSX } from "./jsx-runtime";

type Operand<V> = V | number;

interface Operators<V> {
  [Symbol.operatorPlus](lhs: Operand<V>, rhs: Operand<V>): V;
  [Symbol.operatorMinus](lhs: Operand<V>, rhs: Operand<V>): V;
  [Symbol.operatorStar](lhs: Operand<V>, rhs: Operand<V>): V;
  [Symbol.operatorSlash](lhs: Operand<V>, rhs: Operand<V>): V;
  [Symbol.operatorPercent](lhs: Operand<V>, rhs: Operand<V>): V;
  [Symbol.operatorPreMinus](value: V): V;
}

/** A 2D vector: a `vec2f` on the GPU. */
export interface Vec2 extends Operators<Vec2> {
  x: number;
  y: number;
  readonly yx: Vec2;
}

/** A 3D vector: a `vec3f` on the GPU. */
export interface Vec3 extends Operators<Vec3> {
  x: number;
  y: number;
  z: number;
  readonly xy: Vec2;
  readonly xz: Vec2;
  readonly yz: Vec2;
}

/** A 4D vector, used for colors: a `vec4f` on the GPU. */
export interface Vec4 extends Operators<Vec4> {
  x: number;
  y: number;
  z: number;
  w: number;
  readonly xy: Vec2;
  readonly zw: Vec2;
  readonly xyz: Vec3;
}

type Part = number | Vec2 | Vec3 | Vec4;

// On the CPU a vector is plain data: the operators are only ever compiled.
const components = (parts: Part[], count: number): number[] => {
  const flat = parts.flatMap((part) =>
    typeof part === "number"
      ? [part]
      : [part.x, part.y, (part as Vec3).z, (part as Vec4).w].filter(
          (c) => c !== undefined,
        ),
  );
  return Array.from({ length: count }, (_, i) =>
    flat.length === 1 ? flat[0] : (flat[i] ?? 0),
  );
};

// A scene makes its vectors on the CPU every frame, one or more per drawing:
// one number per component, the usual way to make one, is the vector itself.
const numbers = (parts: Part[], count: number): parts is number[] =>
  parts.length === count && parts.every((part) => typeof part === "number");

export const vec2 = (x: number, y?: number) => {
  if (typeof x === "number" && typeof y === "number") {
    return { x, y } as Vec2;
  }
  const [a, b] = components(y === undefined ? [x] : [x, y], 2);
  return { x: a, y: b } as Vec2;
};

/** `vec3(1)`, `vec3(x, y, z)` or `vec3(xy, z)`. */
export const vec3 = ((...parts: Part[]) => {
  if (numbers(parts, 3)) {
    return { x: parts[0], y: parts[1], z: parts[2] };
  }
  const [x, y, z] = components(parts, 3);
  return { x, y, z };
}) as unknown as {
  (x: number, y?: number, z?: number): Vec3;
  (xy: Vec2, z: number): Vec3;
};

/** `vec4(1)`, `vec4(x, y, z, w)`, `vec4(xyz, w)` or `vec4(xy, z, w)`. */
export const vec4 = ((...parts: Part[]) => {
  if (numbers(parts, 4)) {
    return { x: parts[0], y: parts[1], z: parts[2], w: parts[3] };
  }
  const [x, y, z, w] = components(parts, 4);
  return { x, y, z, w };
}) as unknown as {
  (x: number, y?: number, z?: number, w?: number): Vec4;
  (xyz: Vec3, w: number): Vec4;
  (xy: Vec2, z: number, w: number): Vec4;
};

// Integers. A number is an `f32` on the GPU; one typed `u32` or `i32` is an
// integer there. On the CPU, both are numbers: any number can be passed.
declare const INTEGER: unique symbol;

/** A whole number from 0 to 2³²-1: a `u32` on the GPU. */
export type u32 = number & { readonly [INTEGER]?: "u32" };
/** A whole number from -2³¹ to 2³¹-1: an `i32` on the GPU. */
export type i32 = number & { readonly [INTEGER]?: "i32" };
/** A number: an `f32` on the GPU. The same as `number`. */
export type f32 = number;

// Lists. A shader cannot allocate: whatever a value holds, its size is known
// when compiling. `filter` keeps at most a number of items, its capacity: the
// length of a tuple, or the one written in a `List` type.
declare const CAPACITY: unique symbol;

/**
 * An array of at most `N` items. On the CPU, it is an array: any array can be
 * given for one. On the GPU, `filter` keeps up to `N` of the items it is given:
 * `const near: List<Drawing, 32> = drawings.filter(...)`.
 */
export type List<T, N extends number = 16> = T[] & {
  readonly [CAPACITY]?: N;
};

// Tuples. TypeScript writes the length of a tuple by listing its items,
// `[Vec4, Vec4, Vec4, Vec4, Vec4]`, and types a literal, `[a, b, c]`, as an
// array. `Tuple<Vec4, 5>` is that tuple type, and `tuple(a, b, c)` makes one.
type Repeat<T, N extends number, R extends T[]> = R["length"] extends N
  ? R
  : Repeat<T, N, [...R, T]>;

/**
 * A tuple of `N` items of one type: `Tuple<Vec4, 3>` is `[Vec4, Vec4, Vec4]`.
 * On the GPU, an `array<T, N>`. When `N` is not known, it is an array.
 * TypeScript counts up to `N`, which it does up to 998.
 */
export type Tuple<T, N extends number> = number extends N
  ? T[]
  : Repeat<T, N, []>;

// The constraint names `string` so that names keep their literal types, and
// not `number`: `tuple(0, 0)` is a `[number, number]`, whose items can change.
/**
 * A tuple of what it is given: `tuple(a, b, c)` is a `[T, T, T]`, where the
 * literal `[a, b, c]` is a `T[]`. It works on both sides: on the GPU, it is an
 * `array<T, 3>`.
 */
export const tuple = <T extends (string | NonNullable<unknown>)[]>(
  ...items: T
): T => items;

// `map` on a tuple is a tuple of the same length. The standard library types it
// as an array, whose length is unknown; the length is what the GPU needs. This
// changes types only: `map` already returns as many items as it was given.
// Anything whose length is not known, an array or a type that extends one, is
// mapped to an array, as before.
type Mapped<This extends readonly unknown[], U> = number extends This["length"]
  ? U[]
  : { -readonly [K in keyof This]: U };

declare global {
  interface Array<T> {
    map<U, This extends readonly T[]>(
      this: This,
      fn: (value: T, index: number, array: This) => U,
    ): Mapped<This, U>;
  }
  interface ReadonlyArray<T> {
    map<U, This extends readonly T[]>(
      this: This,
      fn: (value: T, index: number, array: This) => U,
    ): Mapped<This, U>;
  }
}

/** Converts to a `u32`: drops the fraction, and clamps to its range like WGSL. */
export const u32 = (x: number): u32 =>
  Math.min(Math.max(Math.trunc(x), 0), 4294967295) || 0;
/** Converts to an `i32`: drops the fraction, and clamps to its range like WGSL. */
export const i32 = (x: number): i32 =>
  Math.min(Math.max(Math.trunc(x), -2147483648), 2147483647) || 0;
/** Converts to an `f32`. */
export const f32 = (x: number): f32 => Math.fround(x);

/** Stands for something only the GPU does. */
export const gpuOnly = <F>(name: string) =>
  (() => {
    throw new Error(`${name} runs on the GPU only`);
  }) as unknown as F;

type Vector = Vec2 | Vec3 | Vec4;
type Value = number | Vector;
type Unary = <T extends Value>(x: T) => T;
type Binary = <T extends Value>(a: T, b: T | number) => T;

// WGSL's functions, under their names. The compiler turns a call into WGSL's.
// On the CPU they compute the same thing, in doubles, component by component:
// a camera or a palette can be prepared with them before it crosses.

const AXES = ["x", "y", "z", "w"] as const;
type Axis = (typeof AXES)[number];
type Components = Partial<Record<Axis, number>>;

/** The components a vector has: x and y, and z and w if it has them. */
const axesOf = (v: Components) => AXES.filter((axis) => v[axis] !== undefined);

/**
 * `f` on numbers, made to take vectors too: it runs on each component, and a
 * number given with a vector stands for that number in every component.
 */
const lift = <F>(f: (...xs: number[]) => number) =>
  ((...args: Value[]) => {
    const vector = args.find((arg) => typeof arg !== "number") as
      Components | undefined;
    if (!vector) {
      return f(...(args as number[]));
    }
    const out: Components = {};
    for (const axis of axesOf(vector)) {
      out[axis] = f(
        ...args.map((arg) =>
          typeof arg === "number" ? arg : (arg as Components)[axis]!,
        ),
      );
    }
    return out;
  }) as unknown as F;

/** The components of `v`, as numbers. */
const parts = (v: Vector) =>
  axesOf(v as Components).map((axis) => (v as Components)[axis]!);

/** WGSL's `round`: halfway, to the even number. */
const roundEven = (x: number) =>
  Math.abs(x % 1) === 0.5 ? 2 * Math.round(x / 2) : Math.round(x);

export const abs = lift<Unary>(Math.abs);
export const ceil = lift<Unary>(Math.ceil);
export const cos = lift<Unary>(Math.cos);
export const exp = lift<Unary>(Math.exp);
export const floor = lift<Unary>(Math.floor);
export const fract = lift<Unary>((x) => x - Math.floor(x));
export const log = lift<Unary>(Math.log);
export const round = lift<Unary>(roundEven);
export const saturate = lift<Unary>((x) => Math.min(Math.max(x, 0), 1));
export const sign = lift<Unary>(Math.sign);
export const sin = lift<Unary>(Math.sin);
export const sqrt = lift<Unary>(Math.sqrt);
export const tan = lift<Unary>(Math.tan);
export const max = lift<Binary>(Math.max);
export const min = lift<Binary>(Math.min);
export const pow = lift<Binary>(Math.pow);
export const step = lift<Binary>((edge, x) => (x < edge ? 0 : 1));
/** `x` modulo `y`, with the sign of `y`: `x - y * floor(x / y)`. */
export const mod = lift<Binary>((x, y) => x - y * Math.floor(x / y));
export const atan2 = lift<(y: number, x: number) => number>(Math.atan2);
export const clamp = lift<
  <T extends Value>(x: T, low: T | number, high: T | number) => T
>((x, low, high) => Math.min(Math.max(x, low), high));
export const mix = lift<<T extends Value>(a: T, b: T, t: T | number) => T>(
  (a, b, t) => a + (b - a) * t,
);
export const smoothstep = lift<
  <T extends Value>(low: T | number, high: T | number, x: T) => T
>((low, high, x) => {
  const t = Math.min(Math.max((x - low) / (high - low), 0), 1);
  return t * t * (3 - 2 * t);
});
export const dot = <T extends Vector>(a: T, b: T): number => {
  const bs = parts(b);
  return parts(a).reduce((sum, x, i) => sum + x * bs[i], 0);
};
export const length = (v: Vector): number => Math.hypot(...parts(v));
export const distance = <T extends Vector>(a: T, b: T): number =>
  length(lift<Binary>((x, y) => x - y)(a, b));
export const normalize = <T extends Vector>(v: T): T => {
  const l = length(v);
  return lift<Unary>((x) => x / l)(v);
};
export const reflect = <T extends Vector>(v: T, n: T): T => {
  const d = 2 * dot(n, v);
  return lift<Binary>((x, y) => x - d * y)(v, n);
};
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/**
 * The invocation of the pass that renders a component, as WebGPU names it.
 * A pass runs one invocation per cell of its grid.
 */
export interface ComputeContext {
  /**
   * The cell this invocation computes: `global_invocation_id.xy`, whole
   * numbers from 0. The center of the cell is `globalInvocationId + 0.5`.
   */
  globalInvocationId: Vec2;
  /** The size of the grid the pass was given, in cells. */
  gridSize: Vec2;
}

export const useCompute = gpuOnly<() => ComputeContext>("useCompute");

/** What a cell holds once read back: unknown to the types when it came from an element. */
type Kept<T> = T extends JSX.Element ? unknown : T;

/** What a pass computed, read back on the CPU. */
export interface Result<T = unknown> {
  width: number;
  height: number;
  /** One entry per cell, row by row. */
  values: Kept<T>[];
  /** The same cells as the GPU wrote them, when they are numbers or vectors. */
  data?: Float32Array;
}

/**
 * What a pass computed, still on the GPU. A later pass reads it with `at`;
 * awaiting it reads it back.
 */
export interface Grid<T = unknown> extends PromiseLike<Result<T>> {
  width: number;
  height: number;
  /** On the GPU: the size of the grid. */
  readonly size: Vec2;
  /** On the GPU: the cell at these coordinates, clamped to the grid. */
  at(cell: Vec2): T;
}

/**
 * A pass: `kernel` runs on the GPU, once per cell of a grid. If it returns an
 * element, the pass renders it: the component is called, in this cell.
 *
 * The compiler replaces every call: this function is never reached.
 */
export const compute =
  gpuOnly<
    <T>(size: readonly [number, number], kernel: (cell: Vec2) => T) => Grid<T>
  >("compute");
