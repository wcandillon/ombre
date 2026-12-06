import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  // A static site, in `out/`.
  output: "export",
  // Every page is a folder with an index.html.
  trailingSlash: true,
  reactStrictMode: true,
  images: { unoptimized: true },
  env: {
    // Where the playground (apps/example) is served: its Vite dev server.
    EXAMPLE_BASE_URL: process.env.EXAMPLE_BASE_URL ?? "http://localhost:5173",
  },
  turbopack: {
    // The monorepo root.
    root: new URL("../..", import.meta.url).pathname,
  },
};

export default withMDX(config);
