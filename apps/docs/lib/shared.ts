export const appName = "Rétine";
/** As the repository describes it on GitHub. */
export const appDescription =
  "A TypeScript program whose execution crosses from the CPU to the GPU, and from one GPU pass to the next.";
export const siteUrl = process.env.SITE_URL ?? "http://localhost:3000";
/** Where the site is served, for the paths that Next does not prefix itself. */
export const basePath = process.env.BASE_PATH ?? "";
export const docsRoute = "/docs";

// The apps/example playground: run `yarn workspace example dev`.
export const playgroundUrl =
  process.env.EXAMPLE_BASE_URL ?? "http://localhost:5173";
export const githubUrl = "https://github.com/wcandillon/retine";
