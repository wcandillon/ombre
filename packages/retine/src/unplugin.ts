// The bundler plugin: it compiles a program when the bundler loads it, with
// Vite, Rollup, Rolldown, esbuild, webpack, Rspack or Farm. It works one file
// at a time: a program is one module, and the plugin hands it to the compiler
// whole, before any other plugin strips its types.
//
// Which files are programs:
// - a file named `*.gpu.ts` or `*.gpu.tsx`, always;
// - any other script that imports from "@wcandillon/retine" and has a "use gpu" directive.
//   Both are needed: TypeGPU uses the same directive.

import { createUnplugin } from "unplugin";

import { compile, MODULE } from "./compiler";

type Pattern = RegExp | RegExp[];

export interface Options {
  /** Files to consider, besides the rule above. All scripts by default. */
  include?: Pattern;
  /** Files never to compile. `node_modules` by default. */
  exclude?: Pattern;
}

const SCRIPT = /\.[cm]?[jt]sx?$/;
const EXPLICIT = /\.gpu\.[cm]?[jt]sx?$/;
const DIRECTIVE = /^\s*["']use gpu["']/m;
const IMPORTS = new RegExp(
  `\\b(?:from|import)\\s*["']${MODULE}(?:/jsx-runtime)?["']`,
);

const matches = (pattern: Pattern, id: string) =>
  (Array.isArray(pattern) ? pattern : [pattern]).some((p) => p.test(id));

/** The path of a module, without the query a bundler may add (`?import`). */
const pathOf = (id: string) => id.split("?")[0];

/** Whether the file at `id` is one the plugin may compile, before reading it. */
export const isCandidate = (id: string, options: Options = {}) => {
  const file = pathOf(id);
  if (file.startsWith("\0") || !SCRIPT.test(file)) {
    return false;
  }
  if (matches(options.exclude ?? /[\\/]node_modules[\\/]/, file)) {
    return false;
  }
  return options.include ? matches(options.include, file) : true;
};

/** Whether a file is a program: named `*.gpu.tsx`, or importing the language with a "use gpu" directive. */
export const isProgram = (id: string, code: string) =>
  EXPLICIT.test(pathOf(id)) || (DIRECTIVE.test(code) && IMPORTS.test(code));

export const unplugin = createUnplugin((options: Options = {}) => ({
  name: "retine",
  // Before TypeScript is stripped: the compiler reads the types.
  enforce: "pre",
  transformInclude: (id) => isCandidate(id, options),
  transform(code, id) {
    if (!isProgram(id, code)) {
      return undefined;
    }
    const { js, inputs } = compile(pathOf(id), { source: code });
    // A program can take types from other modules: when one changes, the
    // layouts may too, though nothing imports it at runtime.
    for (const input of inputs) {
      if (input !== pathOf(id)) {
        this.addWatchFile(input);
      }
    }
    return { code: js, map: null };
  },
}));

export const vite = unplugin.vite;
export const rollup = unplugin.rollup;
export const rolldown = unplugin.rolldown;
export const esbuild = unplugin.esbuild;
export const webpack = unplugin.webpack;
export const rspack = unplugin.rspack;
export const farm = unplugin.farm;
