// What the build (vite.config.ts) and the page agree on.

/**
 * What a program compiled with the build imports the language from. The page
 * puts the URL of the language in its place.
 */
export const RUNTIME = "retine:runtime";

/** The name of an example in its link: "Hello World" is `hello-world`. */
export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
