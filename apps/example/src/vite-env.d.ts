/// <reference types="vite/client" />

/** The examples, compiled with the build (see vite.config.ts). Empty with the dev server. */
declare module "virtual:compiled" {
  import type { Compiled } from "@/lib/playground";

  const compiled: Record<string, Compiled>;
  export default compiled;
}
