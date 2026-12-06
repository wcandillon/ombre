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
[tsover](https://tsover.swmansion.com/) provides the operator overloading that GPU code can't do without (`p - c` on vectors), and the compiler translates these functions to WGSL.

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

Code can't be sent to a GPU: a pipeline is compiled before anything runs.
So the compiler reads the whole module ahead of time, with TypeScript's own type checker, and splits it in two.

**The CPU half** is your module as JavaScript, with everything meant for the GPU taken out:

```js
const __gpu = __register({ kernels: [/* the WGSL and the layouts of each pass */] });

const circle = ({ c, r }) => __gpu.closure(1, { c, r });
const Tile = __gpu.gpuOnly();

const tiles = __gpu.compute(0, { drawings }, [16, 16]);
const image = await __gpu.compute(1, { tiles }, [256, 256]);
```

- A closure becomes a record: which function it is, and what it captured. Calling `circle` on the CPU runs none of its body.
- A component becomes a placeholder: it only exists on the GPU.
- A call to `compute` becomes the number of a pass, with what its kernel captured.

**The GPU half** is one WGSL module per pass. Each one holds the kernel, the components the pass renders, the closures it can call, and nothing else.

Closures and elements are values on the GPU too:

- A function type such as `Shape` becomes a record: a kind, then the captures of each kind. Calling `shape(p)` is a `switch` on that kind. A new circle is new data; a new kind of shape is a new case, and so a new shader.
- An element becomes a record of the same form: which component, then its props. When a kernel returns an element, the pass calls that component once per cell. If the component returns another element, the pass writes it to a buffer instead, for a later pass to render.

That is how the two passes above work. The first renders `<Tile>` 16 × 16 times and keeps the `<Drawings>` element each tile returns, with the indices of the drawings it kept.
The second reads the element of its tile with `tiles.at(p / 16)` and renders it per pixel, over a short list.
Nothing is read back to the CPU in between, and the second pass binds the very scene buffer the first one uploaded.

**Layouts come from types.** Everything that crosses needs a layout: where each field sits in a buffer.
The compiler derives it from the TypeScript type (`number` is an `f32`, `Vec2` a `vec2f`, an object a struct), so it is never written twice.
The runtime never sees your types: the compiler hands it one manifest per module, the WGSL of each pass and the layouts to follow when writing what a pass captured and reading what it computed.

See [How it compiles](apps/docs/content/docs/compiler.mdx) for the details.

## The package

- `src/language.ts`: what a program imports. Types, constructors, and stand-ins for what only the GPU does.
- `src/compiler.ts`: reads a module with TypeScript's type checker and splits it in two: JavaScript for the CPU, one WGSL module per pass for the GPU.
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
