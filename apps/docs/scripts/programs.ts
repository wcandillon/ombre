// Compiles the Rétine programs the site runs, ahead of time: the compiler needs
// TypeScript's type checker, so it runs here, in Node, and not in the page.
// For each program of programs/, it writes in generated/:
//   <id>.js     the CPU half, which a page imports and calls every frame;
//   <id>.d.ts   what the page knows of it;
//   <id>.json   what a playground shows of it: the program, the CPU half it
//               compiles to, and the WGSL of each pass.
// It imports the language as `@wcandillon/retine`, which next.config.mjs
// resolves to the package's sources. The modules a program imports from the
// playground are pasted into it, as the playground does.

import fs from "fs";
import path from "path";

import { compile } from "../../../packages/retine/src/compiler";
import { inline } from "../../../packages/retine/src/inline";

const CONTEXT = `{
  time: number;
  frame: number;
  mouse: { x: number; y: number; down: boolean };
  width: number;
  height: number;
  scale: number;
}`;

/** The programs of programs/ that pages run, and what the pages know of them. */
const PROGRAMS: Record<string, string> = {
  // The home page's: which flowers it can pick from, and the frame to draw,
  // with the flower it picked.
  hero: `export declare const FLOWERS: number;
export declare const render: (context: ${CONTEXT.replace(/\n}$/, "\n  flower: number;\n}")}) => unknown;
`,
  // Hello World's: it draws the same picture whatever the frame.
  hello: `export declare const render: (context?: ${CONTEXT}) => unknown;
`,
};

const unpragma = (text: string) =>
  text.replace(/^\/\*\* @jsxImportSource .* \*\/\n/m, "");

const programs = path.resolve(__dirname, "../programs");
const out = path.resolve(__dirname, "../generated");

fs.mkdirSync(out, { recursive: true });
for (const [id, types] of Object.entries(PROGRAMS)) {
  const file = path.join(programs, `${id}.tsx`);
  const { js, manifest } = compile(file, {
    runtime: "@wcandillon/retine",
    source: inline(file),
  });
  fs.writeFileSync(path.join(out, `${id}.js`), js);
  fs.writeFileSync(path.join(out, `${id}.d.ts`), types);
  // As people read them: without the pragma that the docs' own type checker
  // needs (its JSX is React's), and without the manifest the CPU half
  // registers, which holds the WGSL shown next to it.
  const source = unpragma(fs.readFileSync(file, "utf8"));
  const cpu = unpragma(js).replace(
    /__register\(\{"kernels".*\}\);$/m,
    "__register(manifest);",
  );
  const kernels = manifest.kernels.map(({ wgsl }) => wgsl);
  fs.writeFileSync(
    path.join(out, `${id}.json`),
    `${JSON.stringify({ source, cpu, kernels }, null, 2)}\n`,
  );
}
console.log(`Compiled ${Object.keys(PROGRAMS).join(", ")} into generated/`);
