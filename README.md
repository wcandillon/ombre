# Rétine

**ré·tine** /ʁe.tin/ *n. f.*

A single TypeScript program whose execution crosses from the CPU to the GPU, and from one GPU pass to the next.
This project was born from writing the ["WebGPU for Two Computers"](https://wcandillon.dev/article/webgpu-for-two-computers) essay.

**[Documentation](https://wcandillon.github.io/retine/)** · **[Playground](https://wcandillon.github.io/retine/examples/hello-world)**

```sh
npm install @wcandillon/retine
```

## Two questions, one syntax each

A Rétine program crosses two boundaries: the one between the CPU and the GPU, and the one between a GPU pass and the next.
To compile it, the compiler needs two answers about every function, and it needs them before the program runs:

- **Where does it run?** A function marked with the `"use gpu"` directive runs on the GPU. The rest runs on the CPU.
- **When is it called?** A plain call is made now. An element such as `<Drawings drawings={tiled} />` is a call written down instead of made: a function and its props, called in the next GPU pass.

Here JSX is not markup: it is a deferred call.

The program below draws a flower. It compiles to a completely self-contained GPU program: `flower` is made on the CPU and called on the GPU, and the pass renders the element `<Drawings />`, once per pixel.

<img src="apps/docs/public/images/examples/hello.png" alt="A pink flower of eight petals, with a yellow heart, on paper" width="480" />

```tsx
// hello.tsx
import {
  atan2,
  color,
  compute,
  cos,
  length,
  max,
  mix,
  round,
  saturate,
  sin,
  useCompute,
  vec2,
  type Vec2,
  type Vec4,
} from "@wcandillon/retine";

// A shape is a function of a position that returns a distance: negative inside.
// A shade is a function of a position that returns a color.
type Shape = (p: Vec2) => number;
type Shade = (p: Vec2) => Vec4;

interface Drawing {
  shape: Shape;
  shade: Shade;
}

// Closures: the props are bound on the CPU, the position on the GPU.

/** `petals` petals around `c`, `r` long, turned by `turn`. A petal is what two discs share. */
const flower = ({ c, r, petals, turn }: { c: Vec2; r: number; petals: number; turn: number }): Shape => (p) => {
  "use gpu";
  // The point, turned onto the nearest petal: y runs along it.
  const q = (p - c) / r;
  const slice = (2 * Math.PI) / petals;
  const a = atan2(q.x, -q.y) - turn;
  const b = a - slice * round(a / slice);
  const petal = length(q) * vec2(sin(b), cos(b));
  return r * max(length(petal - vec2(-0.32, 0.5)) - 0.6, length(petal - vec2(0.32, 0.5)) - 0.6);
};

const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

/** From `inner` at `c` to `outer` at `r` from it. */
const radial = ({ c, r, inner, outer }: { c: Vec2; r: number; inner: Vec4; outer: Vec4 }): Shade => (p) => {
  "use gpu";
  return mix(inner, outer, saturate(length(p - c) / r));
};

const solid = ({ color }: { color: Vec4 }): Shade => () => {
  "use gpu";
  return color;
};

// A component: it runs once per pixel, in the pass that renders it.
const Drawings = ({ drawings, paper }: { drawings: Drawing[]; paper: Vec4 }) => {
  "use gpu";
  const { globalInvocationId } = useCompute();
  const p = globalInvocationId + 0.5;
  let dst = paper;
  for (const { shape, shade } of drawings) {
    dst = mix(dst, shade(p), saturate(0.5 - shape(p)));
  }
  return dst;
};

// Called on the CPU. The scene is data.
export const render = () => {
  const c = vec2(128, 128);
  const drawings: Drawing[] = [
    {
      shape: flower({ c, r: 110, petals: 8, turn: 0 }),
      shade: radial({ c, r: 110, inner: color("#ff3399"), outer: color("#ff9ad5") }),
    },
    {
      shape: circle({ c, r: 25 }),
      shade: solid({ color: color("#ffc200") }),
    },
  ];
  const paper = color("#efeee8");
  return compute([256, 256], () => <Drawings drawings={drawings} paper={paper} />);
};
```

An element can also cross to the next pass. Here `Tile` runs once per tile, and hands the drawings that touch it to the pass that draws the pixels:

```tsx
// Pass one, per tile: keep the drawings that touch the tile.
const Tile = ({ tile, drawings, paper }: { tile: Vec2; drawings: Drawing[]; paper: Vec4 }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile));
  return <Drawings drawings={tiled} paper={paper} />;
};

const tiles = compute([16, 16], (tile) => <Tile tile={tile} drawings={drawings} paper={paper} />);
// Pass two, per pixel: render what its tile kept.
const image = await compute([256, 256], (p) => {
  "use gpu";
  return tiles.at(p / 16);
});
```

Read it as one function, partially applied at each boundary: `flower(props)(p)` across the CPU and the GPU, and `Drawings(props)(p)` across passes.
The [Hello World](https://wcandillon.github.io/retine/examples/hello-world) example in the playground shows the generated WGSL and JavaScript next to the program.
From there, the [examples](https://wcandillon.github.io/retine/examples/flowers) build on each other with more flowers: shading, tiling, and state that stays on the GPU.

## How it works

Rétine's compiler reads your module with TypeScript's type checker and splits it in two: JavaScript for the CPU, and one WGSL module per pass for the GPU.
In the [playground](https://wcandillon.github.io/retine/examples/hello-world) you can see various examples of programs and what they compile to.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/docs/public/images/program-passes-dark.png" />
  <img src="apps/docs/public/images/program-passes-light.png" alt="One module, program.tsx, holds code that runs on the CPU, functions marked use gpu that run on the GPU, and JSX elements that run in the next pass. The compiler turns it into program.js for the CPU and one WGSL module for each pass, as many as the program needs." width="760" />
</picture>

On the CPU, a closure becomes the record of what it captured. Calling `flower` runs none of its body: it returns `{ $closure: 1, captures: { c, r, petals, turn } }`.
When a pass runs, that record is written into a buffer. On the GPU, `shape(p)` switches on its kind and calls the body of `flower` with `c`, `r`, `petals` and `turn`.

`useCompute()` is how a GPU function asks which invocation it is, with WebGPU's names: `globalInvocationId` is the cell it computes (whole numbers from 0, so `globalInvocationId + 0.5` is the center of the cell), and `gridSize` the size of the grid.
It is not a React hook and keeps no state: the compiler replaces it with a value that each pass makes once per cell and hands to every GPU function it calls.
It reads the pass that renders the component, not the one that made the element: in the tiled program, `<Drawings />` is made per tile and rendered per pixel, so its `globalInvocationId` is a pixel.
That is why the pixel is not a prop. See [Components](https://wcandillon.github.io/retine/docs/components#what-usecompute-reads).

Rétine's shaders are compiled ahead of time, so they cannot be recompiled at runtime. If you need runtime compilation, [let us know](https://github.com/wcandillon/retine/issues).

TypeScript types are mapped to their WGSL equivalents: see [Types](https://wcandillon.github.io/retine/docs/types).

## In your app

The bundler plugin compiles programs when your app is built, with Vite, Rollup, Rolldown, esbuild, webpack, Rspack or Farm:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { vite as retine } from "@wcandillon/retine/unplugin";

export default defineConfig({ plugins: [retine()] });
```

A program is one file, and the plugin compiles a file when:

- it is named `*.gpu.ts` or `*.gpu.tsx`, or
- it imports from `@wcandillon/retine` and has a `"use gpu"` directive. The import is required because TypeGPU uses the same directive.

Everything a program's passes run (its components and closures) is declared in that file. Other modules import what it exports and stay untouched.

For `p - c` to type-check in your editor, use [tsover](https://tsover.swmansion.com/) (TypeScript with operator overloading) as your TypeScript (`"typescript": "npm:tsover@^5.9.11"`).
If the rest of your app uses React's JSX, start a program with `/** @jsxImportSource @wcandillon/retine */`.

See [Hello World](https://wcandillon.github.io/retine/docs/hello-world) for giving the runtime its device, and a first program.

