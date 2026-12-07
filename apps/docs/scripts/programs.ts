// Compiles the Rétine programs the site runs, ahead of time: the compiler needs
// TypeScript's type checker, so it runs here, in Node, and not in the page.
// Each program is written to generated/<id>.js, with the types of its
// `render` next to it. It imports the language as `@wcandillon/retine`, which
// next.config.mjs resolves to the package's sources.

import fs from "fs";
import path from "path";

import { compile } from "../../../packages/retine/src/compiler";

/** The examples of the playground (apps/example) that pages run. */
const PROGRAMS = ["iris"];

const examples = path.resolve(__dirname, "../../example/src/examples");
const out = path.resolve(__dirname, "../generated");

const TYPES = `export declare const render: (context: {
  time: number;
  frame: number;
  mouse: { x: number; y: number; down: boolean };
  width: number;
  height: number;
  scale: number;
}) => unknown;
`;

fs.mkdirSync(out, { recursive: true });
for (const id of PROGRAMS) {
  const { js } = compile(path.join(examples, `${id}.tsx`), {
    runtime: "@wcandillon/retine",
  });
  fs.writeFileSync(path.join(out, `${id}.js`), js);
  fs.writeFileSync(path.join(out, `${id}.d.ts`), TYPES);
}
console.log(`Compiled ${PROGRAMS.join(", ")} into generated/`);
