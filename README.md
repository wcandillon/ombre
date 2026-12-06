# Rétine

**ré·tine** /ʁe.tin/ *n. f.* The retina.

A proof of concept for "WebGPU for Two Computers": a TypeScript program whose closures and components cross from the CPU to the GPU, and from one GPU pass to the next.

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

The package is `retine`.

## Commands

```sh
yarn                          # install
yarn test                     # the tests, on the GPU, with image snapshots
yarn workspace example dev    # the playground, http://localhost:5173
yarn workspace docs dev       # the documentation, http://localhost:3000
yarn build                    # the package (tsup) and the docs (a static site)
yarn tsc
yarn lint
```

## What is where

| Folder | What it is |
| --- | --- |
| [packages/retine](packages/retine) | The language, its compiler and its runtime |
| [apps/example](apps/example) | The playground: an editor, a canvas, and the generated WGSL |
| [apps/docs](apps/docs) | The documentation, with Fumadocs |

The setup follows the redraw repository: yarn workspaces, jest with a Dawn device and PNG baselines, the same lint configuration, Fumadocs on Next.js for the docs, Vite for the example app.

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
