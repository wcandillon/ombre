// Compiles the Rétine programs the site runs, ahead of time: the compiler needs
// TypeScript's type checker, so it runs here, in Node, and not in the page.
// Each program is written to generated/<id>.js, with the types of its
// `render` next to it. It imports the language as `@wcandillon/retine`, which
// next.config.mjs resolves to the package's sources. The modules a program
// imports from the playground are pasted into it, as the playground does.

import fs from "fs";
import path from "path";

import { compile } from "../../../packages/retine/src/compiler";
import { inline } from "../../../packages/retine/src/inline";

/** The programs of programs/ that pages run. */
const PROGRAMS = ["hero"];

const programs = path.resolve(__dirname, "../programs");
const out = path.resolve(__dirname, "../generated");

// What the home page knows of the program: which flowers it can pick from,
// and the frame to draw, with the flower it picked.
const TYPES = `export declare const FLOWERS: number;
export declare const render: (context: {
  time: number;
  frame: number;
  mouse: { x: number; y: number; down: boolean };
  width: number;
  height: number;
  scale: number;
  flower: number;
}) => unknown;
`;

fs.mkdirSync(out, { recursive: true });
for (const id of PROGRAMS) {
  const file = path.join(programs, `${id}.tsx`);
  const { js } = compile(file, {
    runtime: "@wcandillon/retine",
    source: inline(file),
  });
  fs.writeFileSync(path.join(out, `${id}.js`), js);
  fs.writeFileSync(path.join(out, `${id}.d.ts`), TYPES);
}
console.log(`Compiled ${PROGRAMS.join(", ")} into generated/`);
