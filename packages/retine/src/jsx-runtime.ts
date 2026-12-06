// JSX in a program is a notation: `<Drawings drawings={tiled} />` is "this
// component, with these props, later". The compiler turns each element into a
// record on the GPU, so nothing here is ever called.

/* eslint-disable @typescript-eslint/no-explicit-any */
export declare namespace JSX {
  /** Any function of props is a component: what it returns is up to it. */
  type ElementType = (props: any) => unknown;
  /** An element: a component and its props, not called yet. */
  interface Element {
    readonly $$element: true;
  }

  interface IntrinsicElements {}
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const compiled = () => {
  throw new Error("JSX is compiled: an element is made on the GPU");
};

export const jsx = compiled;
export const jsxs = compiled;
export const Fragment = compiled;
