import { defineConfig } from "tsup";

export default defineConfig({
  // "retine" is what a program imports and what its CPU half
  // calls: it runs anywhere WebGPU does. The compiler is kept out of it: it
  // needs Node and TypeScript.
  entry: {
    index: "src/index.ts",
    "jsx-runtime": "src/jsx-runtime.ts",
    compiler: "src/compiler.ts",
  },
  format: ["cjs", "esm"],
  dts: true,
  clean: true,
  // The compiler finds the language's types next to itself (import.meta.url).
  shims: true,
  external: ["typescript"],
});
