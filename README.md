# Rétine

**ré·tine** /ʁe.tin/ *n. f.*

A single TypeScript program whose execution crosses from the CPU to the GPU, and from one GPU pass to the next.
This project was born from writing the ["WebGPU for Two Computers"](https://wcandillon.dev/article/webgpu-for-two-computers) essay.

**[Documentation](https://wcandillon.github.io/retine/)** · **[Playground](https://wcandillon.github.io/retine/examples/hello-world)**

```sh
npm install @wcandillon/retine
```

## Two boundaries, one syntax each

A Rétine program can cross two boundaries: the one between the CPU and the GPU, and the one between a GPU pass and the next.
The compiler needs to know about each crossing statically, so each one has its own syntax.

The first boundary is marked by the `"use gpu"` directive: it tells the compiler that a function runs on the GPU.
The second boundary is marked by JSX: an element such as `<Drawings drawings={tiled} />` is a function and its props, invoked in the next GPU pass.

In the example below, which compiles to a completely self-contained GPU program, `circle` is made on the CPU and called on the GPU, and `Tile` hands what it kept to the next pass:

```tsx
// The props are bound on the CPU, the position on the GPU.
const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

// Pass one, per tile: keep the drawings that touch the tile.
const Tile = ({ tile, drawings }: { tile: Vec2; drawings: Drawing[] }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile));
  return <Drawings drawings={tiled} />;
};

const drawings = [{
  shape: circle({ c: vec2(128, 128), r: 64 }),
  shade: gradient(["cyan", "magenta", "yellow"]),
}];

const tiles = compute([16, 16], (tile) => <Tile tile={tile} drawings={drawings} />);
// Pass two, per pixel: render what its tile kept.
const image = await compute([256, 256], (p) => {
  "use gpu";
  return tiles.at(p / 16);
});
```

Read it as one function, partially applied at each boundary: `circle(props)(p)` across the CPU and the GPU, and `Drawings(props)(p)` across passes.
The [Hello World](https://wcandillon.github.io/retine/examples/hello-world) example in the playground shows the generated WGSL and JavaScript next to the program.

## How it works

Rétine's compiler reads your module with TypeScript's type checker and splits it in two: JavaScript for the CPU, and one WGSL module per pass for the GPU.
In the [playground](https://wcandillon.github.io/retine/examples/hello-world) you can see various examples of programs and what they compile to.

On the CPU, a closure becomes the record of what it captured. Calling `circle` runs none of its body: it returns `{ $closure: 1, captures: { c, r } }`.
When a pass runs, that record is written into a buffer. On the GPU, `shape(p)` switches on its kind and calls the body of `circle` with `c` and `r`.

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

