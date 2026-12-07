import fs from "fs";
import path from "path";

import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import { compile } from "../../packages/retine/src/compiler";
import { inline, isProgram } from "../../packages/retine/src/inline";
import type { Manifest } from "../../packages/retine/src/layout";

import { RUNTIME, slug } from "./src/lib/links";

const retine = path.resolve(__dirname, "../../packages/retine/src");
const examples = path.resolve(__dirname, "src/examples");

/** What the page needs of each pass: its WGSL, its size, what a cell holds. */
const kernelsOf = (manifest: Manifest) =>
  manifest.kernels.map(({ wgsl, width, height, output }) => ({
    output: { t: output.t },
    wgsl,
    width,
    height,
  }));

/**
 * The playground's compiler. The page posts the text of a program, and of the
 * modules it imports, to /compile and gets its two halves back: the
 * JavaScript to run, and the WGSL of each pass. The compiler needs
 * TypeScript's type checker, so it runs here, in the dev server, and not in
 * the page.
 */
const playground = (): Plugin => ({
  name: "retine-playground",
  configureServer(server) {
    server.middlewares.use("/compile", (req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        // The program is compiled as if it were next to the examples, where
        // the modules it imports are. Nothing is written there.
        const file = path.join(examples, "playground.tsx");
        // The program is loaded from a blob, where a bare module name
        // resolves to nothing: it imports the language by its URL here.
        const runtime = `http://${req.headers.host}/@fs${retine}/index.ts`;
        res.setHeader("Content-Type", "application/json");
        try {
          // The program, and the modules it imports as they are being
          // edited, by the name it imports them with: `./flowers`.
          const { source, modules = {} } = JSON.parse(body) as {
            source: string;
            modules?: Record<string, string>;
          };
          const texts = Object.fromEntries(
            Object.entries(modules)
              .filter(([name]) => /^\.\/[\w-]+$/.test(name))
              .map(([name, text]) => [path.join(examples, `${name.slice(2)}.tsx`), text]),
          );
          const { js, manifest } = compile(file, {
            runtime,
            source: inline(file, source, texts),
          });
          res.end(JSON.stringify({ js, kernels: kernelsOf(manifest), runtime }));
        } catch (error) {
          const message = String((error as Error).message);
          res.end(
            JSON.stringify({
              error: message.replaceAll(`${examples}/`, "").replaceAll(`${__dirname}/`, ""),
            }),
          );
        }
      });
    });
  },
});

/**
 * The playground as a static site, where there is no server to compile. The
 * examples are compiled with the build, into `virtual:compiled`; the language
 * is a chunk of its own that they import, at `assets/retine.js`. Each example
 * gets its page, `examples/<name>.html`, which GitHub Pages serves at
 * `examples/<name>`; the root of the site is left to the documentation.
 */
const precompiled = (): Plugin => {
  let building = false;
  return {
    name: "retine-precompiled",
    configResolved(config) {
      building = config.command === "build";
    },
    buildStart() {
      if (building) {
        this.emitFile({
          type: "chunk",
          id: path.join(retine, "index.ts"),
          fileName: "assets/retine.js",
          preserveSignature: "strict",
        });
      }
    },
    resolveId(id) {
      return id === "virtual:compiled" ? "\0virtual:compiled" : undefined;
    },
    load(id) {
      if (id !== "\0virtual:compiled") {
        return undefined;
      }
      // With the dev server, every program is compiled when it is edited.
      if (!building) {
        return "export default {};";
      }
      const compiled = Object.fromEntries(
        fs
          .readdirSync(examples)
          .filter((file) => file.endsWith(".tsx"))
          .filter((file) => isProgram(path.join(examples, file)))
          .map((file) => {
            const at = path.join(examples, file);
            const { js, manifest } = compile(at, {
              runtime: RUNTIME,
              source: inline(at),
            });
            const id = file.replace(/\.tsx$/, "");
            return [id, { js, kernels: kernelsOf(manifest), runtime: RUNTIME }];
          }),
      );
      return `export default ${JSON.stringify(compiled)};`;
    },
    writeBundle({ dir }) {
      const page = path.join(dir!, "index.html");
      if (!building || !fs.existsSync(page)) {
        return;
      }
      // The names of the examples, as the list in src/lib/examples.ts gives them.
      const list = fs.readFileSync(
        path.resolve(__dirname, "src/lib/examples.ts"),
        "utf8",
      );
      const names = [...list.matchAll(/^ {4}name: "([^"]+)",$/gm)].map(
        ([, name]) => name,
      );
      const files = fs
        .readdirSync(examples)
        .filter((f) => f.endsWith(".tsx") && isProgram(path.join(examples, f)));
      if (names.length !== files.length) {
        this.error(
          `${names.length} names in src/lib/examples.ts for ${files.length} examples`,
        );
      }
      fs.mkdirSync(path.join(dir!, "examples"), { recursive: true });
      for (const name of ["index", ...names.map(slug)]) {
        fs.copyFileSync(page, path.join(dir!, "examples", `${name}.html`));
      }
      // The root of the site is the documentation's.
      fs.rmSync(page);
    },
  };
};

export default defineConfig(({ command }) => ({
  // Where the site is served: GitHub Pages serves it at /<repository>/.
  base: command === "build" ? (process.env.BASE ?? "/") : "/",
  plugins: [react(), playground(), precompiled()],
  resolve: {
    alias: {
      "@wcandillon/retine/jsx-runtime": path.join(retine, "jsx-runtime.ts"),
      "@wcandillon/retine": path.join(retine, "index.ts"),
    },
  },
  server: {
    // The language's sources are served from the package, outside this app.
    fs: { allow: [path.resolve(__dirname, "../..")] },
    // What the compiler is handed is not part of the app.
    watch: { ignored: ["**/.retine/**"] },
  },
}));
