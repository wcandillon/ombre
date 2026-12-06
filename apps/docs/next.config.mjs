import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

// Where the site is served: GitHub Pages serves it at /<repository>.
const basePath = process.env.BASE_PATH ?? "";

/** @type {import('next').NextConfig} */
const config = {
  // A static site, in `out/`.
  output: "export",
  basePath,
  // Every page is a folder with an index.html.
  trailingSlash: true,
  reactStrictMode: true,
  images: { unoptimized: true },
  env: {
    BASE_PATH: basePath,
    SITE_URL: process.env.SITE_URL ?? "http://localhost:3000",
    // Where the playground (apps/example) is served: its Vite dev server.
    EXAMPLE_BASE_URL: process.env.EXAMPLE_BASE_URL ?? "http://localhost:5173",
  },
  turbopack: {
    // The monorepo root.
    root: new URL("../..", import.meta.url).pathname,
    // The programs in generated/ import the language from its sources.
    resolveAlias: {
      retine: "../../packages/retine/src/index.ts",
    },
  },
};

export default withMDX(config);
