import bouquet from "../examples/bouquet.tsx?raw";
import echoes from "../examples/echoes.tsx?raw";
import flowers from "../examples/flowers.tsx?raw";
import focus from "../examples/focus.tsx?raw";
import fourFlowers from "../examples/four-flowers.tsx?raw";
import garden from "../examples/garden.tsx?raw";
import wildflowers from "../examples/wildflowers.tsx?raw";
import hello from "../examples/hello.tsx?raw";
import meadow from "../examples/meadow.tsx?raw";
import misprint from "../examples/misprint.tsx?raw";
import paperFlowers from "../examples/paper-flowers.tsx?raw";
import pond from "../examples/pond.tsx?raw";
import stickers from "../examples/stickers.tsx?raw";

import { slug } from "./links";

export interface Example {
  /** Its file, and its link before links were named after it: `?example=<id>`. */
  id: string;
  /** What the sidebar says. Its link is made from it: `/examples/<name>`. */
  name: string;
  /** What it shows. */
  title: string;
  /** The text of the program: the playground compiles it as you edit it. */
  source: string;
}

/**
 * The modules examples import, by the name they import them with. Rétine has
 * no imports yet: the compiler is handed the module pasted into the program.
 */
export const modules: Record<string, string> = { "./flowers": flowers };

/** The modules a program imports: their names and their text. */
export const importsOf = (source: string) =>
  Object.entries(modules).filter(([name]) => source.includes(`from "${name}"`));

// Each one adds a feature to the one before.
export const examples: Example[] = [
  {
    id: "hello",
    name: "Hello World",
    title: "One flower: a closure, in one pass",
    source: hello,
  },
  {
    id: "four-flowers",
    name: "Flowers",
    title: "Flowers: shapes combined like numbers",
    source: fourFlowers,
  },
  {
    id: "misprint",
    name: "Misprint",
    title: "Misprint: four inks that multiply",
    source: misprint,
  },
  {
    id: "echoes",
    name: "Echoes",
    title: "Echoes: one distance, many bands",
    source: echoes,
  },
  {
    id: "stickers",
    name: "Stickers",
    title: "Stickers: one shape, grown, shrunk and moved",
    source: stickers,
  },
  {
    id: "garden",
    name: "Garden",
    title: "Garden: four kinds of closures, one array",
    source: garden,
  },
  {
    id: "wildflowers",
    name: "Wildflowers",
    title: "Wildflowers: flowers sown from a seed, layer by layer",
    source: wildflowers,
  },
  {
    id: "meadow",
    name: "Meadow",
    title: "Meadow: two passes, a tile keeps what reaches it",
    source: meadow,
  },
  {
    id: "bouquet",
    name: "Bouquet",
    title: "Bouquet: a tile knows what covers it, and skips what it hides",
    source: bouquet,
  },
  {
    id: "focus",
    name: "Focus",
    title: "Focus: three passes, the lens is a closure, press to focus",
    source: focus,
  },
  {
    id: "paper-flowers",
    name: "Paper Flowers",
    title:
      "Paper Flowers: in 3D, a tile marches a cone, its pixels go on from there",
    source: paperFlowers,
  },
  {
    id: "pond",
    name: "Pond",
    title: "Pond: the water stays on the GPU, press to ripple",
    source: pond,
  },
];

/** The link to an example: `<base>examples/<its name>`. */
export const linkTo = (example: Example) =>
  `${import.meta.env.BASE_URL}examples/${slug(example.name)}`;

/**
 * The example a URL names: `examples/<name>` under the base of the site, or an
 * older `?example=<id>`. The first one otherwise.
 */
export const linked = ({ pathname, search }: Location) => {
  const base = import.meta.env.BASE_URL;
  const path = pathname.startsWith(base)
    ? pathname.slice(base.length)
    : pathname.slice(1);
  const [folder, name = ""] = path.replace(/\.html$/, "").split("/");
  const id = new URLSearchParams(search).get("example");
  return (
    examples.find(
      (example) =>
        (folder === "examples" || folder === "example") &&
        slug(example.name) === name,
    ) ??
    examples.find((example) => example.id === id) ??
    examples[0]
  );
};
