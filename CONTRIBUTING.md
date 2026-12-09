# Contributing to Rétine

The repository is a yarn workspace.

```sh
yarn                          # install
yarn test                     # the tests, on the GPU
yarn workspace example dev    # the playground
yarn workspace docs dev       # the documentation
yarn tsc                      # type-check everything
yarn lint
```

| Folder | What it is |
| --- | --- |
| `packages/retine` | The language, its compiler and its runtime |
| `apps/example` | The playground: an editor, a canvas, and the generated WGSL |
| `apps/docs` | The documentation |

## The package

| File | What it is |
| --- | --- |
| [`language.ts`](packages/retine/src/language.ts) | What a program imports: types, constructors, WGSL's functions for the CPU, and stand-ins for what only the GPU does |
| [`compiler.ts`](packages/retine/src/compiler.ts) | Reads a module with TypeScript's type checker and splits it in two |
| [`layout.ts`](packages/retine/src/layout.ts) | Sizes, alignments and offsets, with WGSL's rules for storage buffers |
| [`runtime.ts`](packages/retine/src/runtime.ts) | What the CPU half calls: it uploads what a pass captured and reads what it computed |
| [`unplugin.ts`](packages/retine/src/unplugin.ts) | The bundler plugin: it picks the files that are programs and hands each one to the compiler |

The compiler is written against the TypeScript compiler API.
The `typescript` package it imports is [tsover](https://github.com/software-mansion/tsover), a fork of TypeScript that adds operator overloading, installed under the name `typescript` (`"typescript": "npm:tsover@^5.9.11"`).

What the compiler does to a module, and what each type becomes, is in the documentation: [Compiler](https://wcandillon.github.io/retine/docs/compiler) and [Types](https://wcandillon.github.io/retine/docs/types).

## The tests

The tests compile programs and run them on a real GPU, in Node, through Dawn (the [`webgpu`](https://www.npmjs.com/package/webgpu) package).
`src/__tests__/fixtures` holds programs written for the tests.
`Examples.test.ts` runs every example of the playground. `Programs.test.ts` runs larger programs that are not examples (ray marching, fluids, reaction-diffusion, splatting...), kept in `src/__tests__/programs`.
Pictures are compared to PNG baselines in `packages/retine/snapshots`.

```sh
yarn workspace @wcandillon/retine test
UPDATE_SNAPSHOT=1 yarn workspace @wcandillon/retine test   # rewrite the baselines
DAWN_DUMP=1 yarn workspace @wcandillon/retine test         # print every shader as the driver gets it
```

When a picture differs, the test leaves a `.test.png` and a `.diff.png` next to the baseline.
Both halves of every compiled program are written to `packages/retine/.retine/`, to be read when a test fails.

## Adding an example

1. Write it in `apps/example/src/examples/<id>.tsx`, exporting `render({ time, frame, mouse, width, height, scale })`: see [A playground program](apps/docs/content/docs/hello-world.mdx#a-playground-program).
2. List it in `apps/example/src/lib/examples.ts`: its name gives its link.
3. Add it to `src/__tests__/Examples.test.ts`, and run the tests with `UPDATE_SNAPSHOT=1`.
4. For a picture of it in the documentation, add it to `src/__tests__/Docs.test.ts` too.

An example writes out what it teaches, and imports what an earlier example taught, from the modules next to it in `apps/example/src/examples`:

| Module | What it holds | Imported by |
| --- | --- | --- |
| `flowers.tsx` | Shapes, operators, frames, petals and rings | Every example but Hello World |
| `cards.tsx` | The page of four cards | Flowers, Misprint, Echoes, Stickers, Wildflowers |
| `drawings.tsx` | Hello World's shapes and shades, `Drawings`, and the tile test | Meadow, Bouquet, Focus, Bloom |
| `paper.tsx` | The 3D flowers, the light and the camera | Paper Flowers |

A module can hold closures: the compiler only makes kinds of the ones a program can make.
A new module is listed in `modules` in `apps/example/src/lib/examples.ts`; the playground shows each module a program imports in a tab next to it, where it can be edited.
A program is one module, so an import is a trick: `packages/retine/src/inline.ts` pastes the modules at the end of the program before it is compiled, in the playground and in the tests.
A top-level name cannot be declared in both, and the top level of a program cannot read a constant of a module: it comes after.

## The site

The documentation and the playground are deployed as one static site on GitHub Pages.
The playground compiles its examples with the build. The home page of the documentation runs `apps/docs/programs/hero.tsx`, which draws one of four flowers, picked at random by the page: `apps/docs/scripts/programs.ts` compiles it, through `inline.ts`, before Next builds the site.
Until it runs, or without WebGPU, the page shows the picture of the same flower, `apps/docs/public/images/hero-<n>.png`.

Those pictures, and the pictures of the examples in `apps/docs/public/images/examples`, are baselines of `src/__tests__/Docs.test.ts`.
When a change to a program changes its picture, write them again:

```sh
UPDATE_SNAPSHOT=1 yarn workspace @wcandillon/retine test Docs
```
