// How a value sits in a buffer. The compiler computes these from the program's
// types; the runtime follows them to write what the CPU sends and to read what
// a pass computed. Offsets and sizes follow WGSL's rules for storage buffers.

export type Layout =
  | {
      t: "f32" | "u32" | "i32" | "vec2f" | "vec3f" | "vec4f";
      size: number;
      align: number;
    }
  | {
      t: "struct";
      size: number;
      align: number;
      fields: { name: string; offset: number; layout: Layout }[];
    }
  /** A closure or an element: which code (`kind`, a u32 at offset 0) and, for each kind, what it captured. */
  | { t: "union"; size: number; align: number; kinds: UnionKind[] }
  /** A list of indices into another buffer: a count, then `capacity` u32. */
  | { t: "view"; size: number; align: number; capacity: number }
  /** Up to `capacity` items in place, after their count: what `filter` keeps of a tuple. */
  | {
      t: "list";
      size: number;
      align: number;
      capacity: number;
      /** Where the first item starts: after the count, at the alignment of an item. */
      items: number;
      element: Layout;
    }
  /** A tuple: `length` items in place, one stride apart. */
  | {
      t: "array";
      size: number;
      align: number;
      length: number;
      element: Layout;
    };

export interface UnionKind {
  /** The value of `kind` in the buffer; 0 is "nothing". */
  id: number;
  /** For a closure made on the CPU: the id of the function it came from. */
  closure?: number;
  /** For an element: the name of its component. */
  component?: string;
  offset: number;
  layout: Layout;
}

const roundUp = (value: number, to: number) => Math.ceil(value / to) * to;

export const primitive = (
  t: "f32" | "u32" | "i32" | "vec2f" | "vec3f" | "vec4f",
): Layout => {
  // A vec3f takes 12 bytes and is aligned like a vec4f.
  const size = { f32: 4, u32: 4, i32: 4, vec2f: 8, vec3f: 12, vec4f: 16 }[t];
  return { t, size, align: t === "vec3f" ? 16 : size };
};

export const structLayout = (
  fields: { name: string; layout: Layout }[],
): Layout => {
  let offset = 0;
  let align = 4;
  const placed = fields.map(({ name, layout }) => {
    offset = roundUp(offset, layout.align);
    const field = { name, offset, layout };
    offset += layout.size;
    align = Math.max(align, layout.align);
    return field;
  });
  return {
    t: "struct",
    size: roundUp(Math.max(offset, 4), align),
    align,
    fields: placed,
  };
};

export const unionLayout = (
  kinds: { id: number; closure?: number; component?: string; layout: Layout }[],
): Layout => {
  // The same placement as a struct { kind: u32, k1: ..., k2: ... }.
  const asStruct = structLayout([
    { name: "kind", layout: primitive("u32") },
    ...kinds.map((kind) => ({ name: `k${kind.id}`, layout: kind.layout })),
  ]) as Extract<Layout, { t: "struct" }>;
  return {
    t: "union",
    size: asStruct.size,
    align: asStruct.align,
    kinds: kinds.map((kind, i) => ({
      ...kind,
      offset: asStruct.fields[i + 1].offset,
    })),
  };
};

export const viewLayout = (capacity: number): Layout => ({
  t: "view",
  size: 4 + 4 * capacity,
  align: 4,
  capacity,
});

/** The distance between two elements of an array of this layout. */
export const stride = (layout: Layout) => roundUp(layout.size, layout.align);

export const arrayLayout = (element: Layout, length: number): Layout => ({
  t: "array",
  size: stride(element) * length,
  align: element.align,
  length,
  element,
});

/** The same placement as a struct { count: u32, items: array<T, capacity> }. */
export const listLayout = (element: Layout, capacity: number): Layout => {
  const asStruct = structLayout([
    { name: "count", layout: primitive("u32") },
    { name: "items", layout: arrayLayout(element, capacity) },
  ]) as Extract<Layout, { t: "struct" }>;
  return {
    t: "list",
    size: asStruct.size,
    align: asStruct.align,
    capacity,
    items: asStruct.fields[1].offset,
    element,
  };
};

/**
 * A struct as a uniform buffer wants it, where it is a field of another: it
 * starts on 16 bytes, and what follows it starts 16 bytes further at least.
 */
export const inUniform = (layout: Layout): Layout => ({
  ...layout,
  align: 16,
  size: roundUp(layout.size, 16),
});

/** One pass, as the compiler hands it to the runtime. */
export interface Kernel {
  wgsl: string;
  /** The size of its grid, when it is known when compiling. Otherwise the CPU gives it when the pass runs. */
  width?: number;
  height?: number;
  /** What one cell of the output holds. The output is binding 0. */
  output: Layout;
  /** The arrays the kernel captured on the CPU: uploaded as they are at dispatch. */
  uploads: { capture: string; global: string; layout: Layout }[];
  /** The outputs of earlier passes the kernel captured. */
  grids: { capture: string; global: string }[];
  /**
   * The buffers to bind, in order, from binding 1. Each is named by its WGSL
   * global: an upload of this pass, a captured grid, or a buffer an earlier
   * pass uploaded, that what it computed still points into.
   */
  bindings: string[];
  /**
   * The plain values the kernel captured, in one struct after the buffers
   * above: a uniform buffer when its layout fits one, a storage buffer
   * otherwise.
   */
  values?: { layout: Layout; uniform: boolean };
}

export interface Manifest {
  kernels: Kernel[];
}
