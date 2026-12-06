# Rétine

**ré·tine** /ʁe.tin/ *n. f.*

A TypeScript program whose execution crosses from the CPU to the GPU, and from one GPU pass to the next.
This project was born from writing the ["WebGPU for Two Computers"](https://wcandillon.dev/article/webgpu-for-two-computers) essay.

**[Documentation](https://wcandillon.github.io/retine/)** · **[Playground](https://wcandillon.github.io/retine/examples/hello-world)**

```sh
npm install retine
```

## Two boundaries, one syntax each

A Rétine program can cross two boundaries: the one between the CPU and the GPU, and the one between a GPU pass and the next.
The compiler needs to know about each crossing statically, so each one has its own syntax.

The first is the `"use gpu"` directive: it tells the compiler that a function runs on the GPU.
[tsover](https://tsover.swmansion.com/) adds operator overloading to TypeScript, so `p - c` works on vectors.

The second is JSX: an element such as `<Drawings drawings={tiled} />` is a component and its props, not called yet.
A pass that returns one hands it to the next pass, which renders it.

```tsx
const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {
  "use gpu";
  return length(p - c) - r;
};

const Tile = ({ tile, drawings }: { tile: Vec2; drawings: Drawing[] }) => {
  "use gpu";
  const tiled = drawings.filter(({ shape }) => touches(shape, tile));
  return <Drawings drawings={tiled} />;
};

const tiles = compute([16, 16], (tile) => <Tile tile={tile} drawings={drawings} />);
const image = await compute([256, 256], (p) => {
  "use gpu";
  return tiles.at(p / 16);
});
```

The [Hello World](https://wcandillon.github.io/retine/examples/hello-world) example in the playground shows the generated WGSL and JavaScript next to the program.

## How it works

Rétine's compiler reads your module with TypeScript's type checker and splits it in two: JavaScript for the CPU, and one WGSL module per pass for the GPU.

On the CPU, a closure becomes the record of what it captured. Calling `circle` runs none of its body: it returns `{ $closure: 1, captures: { c, r } }`.
When a pass runs, that record is written into a buffer. On the GPU, `shape(p)` switches on its kind and calls the body of `circle` with `c` and `r`.

```js
// The CPU half of the program above
const circle = ({ c, r }) => __gpu.closure(1, { c, r });
const Tile = __gpu.gpuOnly();

const tiles = __gpu.compute(0, { drawings }, [16, 16]);
const image = await __gpu.compute(1, { tiles }, [256, 256]);
```

Two things follow from this design:

- **Changing the scene is new data.** A new circle is uploaded; only a new kind of shape needs a new shader.
- **The compiler runs ahead of time.** It needs TypeScript's type checker, so it runs in Node, when your app is built.

### Layouts come from types

Every value that crosses to the GPU needs a layout: where each field sits in a buffer.
You never write one: the compiler derives it from your types.

| TypeScript | WGSL |
| --- | --- |
| `number` | `f32` |
| `u32`, `i32` | `u32`, `i32` |
| `Vec2`, `Vec3`, `Vec4` | `vec2f`, `vec3f`, `vec4f` |
| An object type | A struct, fields in order. An object literal on the GPU makes one |
| A tuple, such as `[Vec2, Vec2, Vec2]` | A fixed-size array, `array<vec2f, 3>`, stored inline |
| An array, `T[]` | A storage buffer of any length |
| A function type, such as `Shape` | A tagged union: a `kind`, then the captures of each function of that type in the module. WGSL has no function pointers: a call is a `switch` on the kind |
| A JSX element | A tagged union: a `kind`, then the props of each component |

Use a tuple when the length is fixed: it travels inside the value that holds it.
An array can be as long as you like, so it gets a buffer of its own.

## In your app

The bundler plugin compiles programs when your app is built, with Vite, Rollup, Rolldown, esbuild, webpack, Rspack or Farm:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { vite as retine } from "retine/unplugin";

export default defineConfig({ plugins: [retine()] });
```

A program is one file, and the plugin compiles a file when:

- it is named `*.gpu.ts` or `*.gpu.tsx`, or
- it imports from `retine` and has a `"use gpu"` directive. The import is required because TypeGPU uses the same directive.

Everything a program's passes run (its components and closures) is declared in that file. Other modules import what it exports and stay untouched.

For `p - c` to type-check in your editor, use tsover as your TypeScript (`"typescript": "npm:tsover@^5.9.11"`).
If the rest of your app uses React's JSX, start a program with `/** @jsxImportSource retine */`.

See [Installation](https://wcandillon.github.io/retine/docs/installation) for giving the runtime its device.

## Examples

Each example is one file in [apps/example/src/examples](apps/example/src/examples). Open it in the [playground](https://wcandillon.github.io/retine/examples/hello-world) to edit it and read the WGSL it compiles to.

| Example | What it shows |
| --- | --- |
| `hello` | A closure made on the CPU, called per pixel |
| `iris` | An eye that follows the pointer, in one pass |
| `raymarch` | Ray marching: solids as closures, in one pass |
| `solar` | A glow over noise, in one pass |
| `ghosted-o` | A ring blurred in closed form |
| `primitives` | Twenty-two solids, with shadows and occlusion |
| `tiles` | Two passes: a tile hands its pixels an element |
| `pick` | A tile picks which component its pixels render |
| `cone-march` | Ray marching in two passes: a cone per tile, then a ray per pixel |
| `life` | Game of Life: each generation is a pass over the one before |
| `reaction-diffusion` | Gray-Scott: twelve passes per frame, one kernel |
| `jump-flood` | A Voronoi diagram by jump flooding: nine passes, one kernel |
| `fluid` | Stable Fluids: twenty-five passes per frame |
| `film` | Film membranes: 4096 oriented particles, drag to orbit. Forked from [compute.toys/view/3203](https://compute.toys/view/3203) |
| `buddhabrot` | Orbits sorted by pixel, without atomics |
| `black-hole` | Particles in curved space, drag to orbit |

## Limits

Rétine is a proof of concept: a small language, filtered lists of 16 items at most, one module per program, and a compiler that needs Node.
See [Limits](https://wcandillon.github.io/retine/docs/limits).

## Development

```sh
yarn                          # install
yarn test                     # the tests, on a real GPU
yarn workspace example dev    # the playground
yarn workspace docs dev       # the documentation
```

How the compiler, the layouts and the runtime fit together is in [Architecture](https://wcandillon.github.io/retine/docs/architecture).
