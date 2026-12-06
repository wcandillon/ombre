# Rétine

**ré·tine** /ʁe.tin/ *n. f.*

A TypeScript program whose execution crosses from the CPU to the GPU, and from one GPU pass to the next.
This project was born from writing the ["WebGPU for Two Computers"](https://wcandillon.dev/article/webgpu-for-two-computers) essay.

```sh
npm install retine
```

## Two Boundaries, One Syntax Each

A Rétine program can cross two boundaries: the one between the CPU and the GPU, and the one between a GPU pass and the next.
The compiler needs to know about each crossing statically, so each one has its own syntax.

The first is the `"use gpu"` directive: it tells the compiler that a function runs on the GPU.
[tsover](https://tsover.swmansion.com/) provides the much needed operator overloading feature needed to write shaders in TypeScript.

The second is JSX: an element such as `<Drawings drawings={tiled} />` is a component and its props, not called yet.
A pass that returns one hands it to the next pass, which renders it.
The [Hello World](https://wcandillon.github.io/retine/examples/hello-world) example shows the generated WGSL and JavaScript next to the program.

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

## How It Works

Rétine has its own compiler: [`compile()`](packages/retine/src/compiler.ts#L299), written against the TypeScript compiler API.
The `typescript` package it imports is [tsover](https://github.com/software-mansion/tsover), a fork of TypeScript that adds operator overloading, installed under the name `typescript` (`"typescript": "npm:tsover@^5.9.11"`).

### Layouts come from types

Every value that crosses to the GPU needs a layout: where each field sits in a buffer.

| TypeScript | WGSL |
| --- | --- |
| `number` | `f32` |
| `Vec2`, `Vec3`, `Vec4` | `vec2f`, `vec3f`, `vec4f` |
| An object type | A struct, fields in order |
| An array | A storage buffer |
| A function type, such as `Shape` | A tagged union: a `kind`, then the captures of each function of that type in the module |
| A JSX element | A tagged union: a `kind`, then the props of each component |

From each of these, [`layout.ts`](packages/retine/src/layout.ts) computes sizes, alignments and offsets with WGSL's rules for storage buffers. A layout is plain JSON. Here is `Shape` in the tiles example, with `circle` as its only kind:

```json
{ "t": "union", "size": 24, "align": 8, "kinds": [
  { "id": 1, "closure": 1, "offset": 8, "layout": { "t": "struct", "size": 16, "fields": [
    { "name": "c", "offset": 0, "layout": { "t": "vec2f" } },
    { "name": "r", "offset": 8, "layout": { "t": "f32" } }
  ] } }
] }
```

The runtime never sees a type. It [writes](packages/retine/src/runtime.ts#L53) what the CPU captured with a `DataView`, following these layouts, and [reads](packages/retine/src/runtime.ts#L104) back what a pass computed the same way.

### From one module to two halves

1. **[Type check](packages/retine/src/compiler.ts#L304-L351).** The compiler creates a program with tsover's `ts.createProgram`. [`language.ts`](packages/retine/src/language.ts#L8-L22) declares the operators of the vector types (`Symbol.operatorMinus`...), so `p - c` type checks as a `Vec2`. Any type error stops the compilation.
2. **[Collect](packages/retine/src/compiler.ts#L551-L630).** One walk over the syntax tree finds three things: calls to `compute` (each one is a pass), `"use gpu"` functions at the top of the module (functions and components), and `"use gpu"` functions inside a CPU function (closures). A closure gets its type from where it is used (`Shape`, the return type of `circle`). Its [captures](packages/retine/src/compiler.ts#L496-L528) come from resolving each identifier to its symbol: whatever is declared outside the closure but inside the function around it is captured. Module constants are pasted into the shader instead.
3. **[Write the WGSL of each pass](packages/retine/src/compiler.ts#L1473-L1611).** Starting from the kernel, the compiler walks the body [statement](packages/retine/src/compiler.ts#L1284) by statement and writes WGSL text, each [expression](packages/retine/src/compiler.ts#L862) carrying its GPU type. A [function](packages/retine/src/compiler.ts#L1014-L1045) is compiled the first time it is called, once per set of argument types: `Drawings` gets one version for the whole scene and one for the filtered list of a tile. So each module only holds what its kernel can reach. A [call to a closure](packages/retine/src/compiler.ts#L1047-L1097) becomes a `switch` on its kind. What the kernel captured is sorted: arrays become storage buffers, the results of earlier passes are bound as they are, and everything else goes into one `Values` struct.
4. **[Write the JavaScript](packages/retine/src/compiler.ts#L1613-L1682).** TypeScript emits the same module, with a transformer that runs before its own. It replaces every closure with the record of what it captured, every GPU-only function with a placeholder, and every `compute` with the number of its pass. The manifest, the WGSL and the layouts of every pass, goes at the top:

```js
const __gpu = __register({ kernels: [/* the WGSL and the layouts of each pass */] });

const circle = ({ c, r }) => __gpu.closure(1, { c, r });
const Tile = __gpu.gpuOnly();

const tiles = __gpu.compute(0, { drawings }, [16, 16]);
const image = await __gpu.compute(1, { tiles }, [256, 256]);
```

Calling `circle` on the CPU runs none of its body: it returns `{ $closure: 1, captures: { c, r } }`.
When a pass runs, the runtime writes that record into a buffer as kind `1` of `Shape`. On the GPU, `shape(p)` switches on that kind and calls the body of `circle` with `c` and `r`.

Two things follow from this design:

- Changing the scene is new data. A new circle is uploaded; only a new kind of shape needs a new shader.
- The compiler needs TypeScript's type checker, so it runs in Node, ahead of time. The playground posts each program to its dev server for that reason.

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
For `p - c` to type-check in your editor, use tsover as your TypeScript (`"typescript": "npm:tsover@^5.9.11"`). If the rest of your app uses React's JSX, start a program with `/** @jsxImportSource retine */`.

## The package

- `src/language.ts`: what a program imports. Types, constructors, and stand-ins for what only the GPU does.
- `src/compiler.ts`: reads a module with TypeScript's type checker and splits it in two: JavaScript for the CPU, one WGSL module per pass for the GPU.
- `src/unplugin.ts`: the bundler plugin. It picks the files that are programs and hands each one to the compiler.
- `src/runtime.ts`: what the CPU half calls. It uploads what a pass captured and reads what it computed, following the layouts the compiler gives it.
- `src/__tests__`: programs (`fixtures/`) compiled and run on a real GPU. Pictures are compared to `snapshots/`.

```sh
yarn workspace retine test
UPDATE_SNAPSHOT=1 yarn workspace retine test   # rewrite the baselines
```

Both halves of every compiled program are written to `packages/retine/.retine/`.

## The examples

Ten programs in [apps/example/src/examples](apps/example/src/examples), each one file:

| Example | What it shows |
| --- | --- |
| `hello` | A closure made on the CPU, called per pixel |
| `raymarch` | Ray marching: solids as closures, in one pass |
| `tiles` | Two passes: a tile hands its pixels an element |
| `pick` | A tile picks which component its pixels render |
| `cone-march` | Ray marching in two passes: a cone per tile, then a ray per pixel |
| `life` | Game of Life: each generation is a pass over the one before |
| `reaction-diffusion` | Gray-Scott: twelve passes per frame, one kernel |
| `jump-flood` | A Voronoi diagram by jump flooding: eight passes, one kernel |
| `fluid` | Stable Fluids: twenty-five passes per frame |
| `film` | Film membranes: 4096 oriented particles, eleven passes per frame, drag to orbit. Forked from [compute.toys/view/3203](https://compute.toys/view/3203) |

The tests run every one of them and compare its picture to `packages/retine/snapshots/examples`.

## The playground

The page posts the program to the dev server, which compiles it (the compiler needs TypeScript's type checker, so it runs in Node) and answers with both halves. The page loads the CPU half and calls its `render(time, mouse, size)` every frame: `size` is the side of the picture in device pixels, and the page draws the last pass straight from its GPU buffer. Each example has a link named after it: `/examples/film-membranes`.

It only works with `yarn workspace example dev`: there is no static build of it.

## Limits

See [the docs](apps/docs/content/docs/limits.mdx). In short: a small language, lists of 16 items at most, one module per program, and a compiler that needs Node.
