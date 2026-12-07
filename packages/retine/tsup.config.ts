import { defineConfig } from "tsup";

export default defineConfig({
  // "@wcandillon/retine" is what a program imports and what its CPU half
  // calls: it runs anywhere WebGPU does. The compiler is kept out of it: it
  // needs Node and TypeScript.
  entry: {
    index: "src/index.ts",
    "jsx-runtime": "src/jsx-runtime.ts",
    compiler: "src/compiler.ts",
    // The bundler plugin: the compiler, run when a program is loaded.
    unplugin: "src/unplugin.ts",
  },
  format: ["cjs", "esm"],
  dts: {
    // The operators of Vec2... are declared with tsover's symbols. Bundling
    // drops the import of language.ts that declares them, and without it no
    // program type-checks against the published package.
    banner: '/// <reference types="tsover-runtime" />',
  },
  clean: true,
  // The compiler finds the language's types next to itself (import.meta.url).
  shims: true,
  external: ["typescript"],
});
