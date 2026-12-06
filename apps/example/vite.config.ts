import fs from "fs";
import path from "path";

import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import { compile } from "../../packages/retine/src/compiler";

const retine = path.resolve(__dirname, "../../packages/retine/src");

/**
 * The playground's compiler. The page posts the text of a program to
 * /compile and gets its two halves back: the JavaScript to run, and the WGSL
 * of each pass. The compiler needs TypeScript's type checker, so it runs
 * here, in the dev server, and not in the page.
 */
const playground = (): Plugin => ({
  name: "retine-playground",
  configureServer(server) {
    server.middlewares.use("/compile", (req, res) => {
      let source = "";
      req.on("data", (chunk) => (source += chunk));
      req.on("end", () => {
        const file = path.resolve(__dirname, ".retine/playground.tsx");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, source);
        // The program is loaded from a blob, where a bare module name
        // resolves to nothing: it imports the language by its URL here.
        const runtime = `http://${req.headers.host}/@fs${retine}/index.ts`;
        res.setHeader("Content-Type", "application/json");
        try {
          const { js, manifest } = compile(file, { runtime });
          const kernels = manifest.kernels.map(({ wgsl, width, height, output }) => ({
            output: { t: output.t },
            wgsl,
            width,
            height,
          }));
          res.end(JSON.stringify({ js, kernels, runtime }));
        } catch (error) {
          const message = String((error as Error).message);
          res.end(
            JSON.stringify({ error: message.replaceAll(`${__dirname}/`, "") }),
          );
        }
      });
    });
  },
});

export default defineConfig({
  plugins: [react(), playground()],
  resolve: {
    alias: {
      "retine/jsx-runtime": path.join(retine, "jsx-runtime.ts"),
      "retine": path.join(retine, "index.ts"),
    },
  },
  server: {
    // The language's sources are served from the package, outside this app.
    fs: { allow: [path.resolve(__dirname, "../..")] },
    // What the compiler is handed is not part of the app.
    watch: { ignored: ["**/.retine/**"] },
  },
});
