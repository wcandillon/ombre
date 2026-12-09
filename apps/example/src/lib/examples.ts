import blackHole from "../examples/black-hole.tsx?raw";
import bloom from "../examples/bloom.tsx?raw";
import bouquet from "../examples/bouquet.tsx?raw";
import cards from "../examples/cards.tsx?raw";
import drawings from "../examples/drawings.tsx?raw";
import echoes from "../examples/echoes.tsx?raw";
import flowers from "../examples/flowers.tsx?raw";
import focus from "../examples/focus.tsx?raw";
import fourFlowers from "../examples/four-flowers.tsx?raw";
import garden from "../examples/garden.tsx?raw";
import hello from "../examples/hello.tsx?raw";
import holofoilDice from "../examples/holofoil-dice.tsx?raw";
import infinitePong from "../examples/infinite-pong.tsx?raw";
import meadow from "../examples/meadow.tsx?raw";
import misprint from "../examples/misprint.tsx?raw";
import paper from "../examples/paper.tsx?raw";
import paperFlowers from "../examples/paper-flowers.tsx?raw";
import pond from "../examples/pond.tsx?raw";
import rayMarching from "../examples/ray-marching.tsx?raw";
import spaced from "../examples/spaced.tsx?raw";
import stickers from "../examples/stickers.tsx?raw";
import voxelFlow from "../examples/voxel-flow.tsx?raw";
import wildflowers from "../examples/wildflowers.tsx?raw";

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
 * no imports yet: the compiler is handed the modules pasted into the program.
 */
export const modules: Record<string, string> = {
  "./flowers": flowers,
  "./cards": cards,
  "./drawings": drawings,
  "./paper": paper,
};

/** The names of the modules `text` imports: `./flowers`. */
const importedBy = (text: string) =>
  [...text.matchAll(/^import\s*\{[^}]*\}\s*from\s*"(\.\/[\w-]+)";?/gm)].map(
    ([, name]) => name,
  );

/**
 * The modules a program imports, and those they import, with their texts:
 * `texts` holds them as they are being edited. The program's own first.
 */
export const importsOf = (source: string, texts = modules) => {
  const found: string[] = [];
  const visit = (text: string) => {
    for (const name of importedBy(text)) {
      if (!found.includes(name) && texts[name] !== undefined) {
        found.push(name);
        visit(texts[name]);
      }
    }
  };
  visit(source);
  return found.map((name) => [name, texts[name]] as const);
};

// Hello World and Ray Marching first, then the flowers, then shaders forked
// from compute.toys.
export const examples: Example[] = [
  {
    id: "hello",
    name: "Hello World",
    title: "One flower: a closure, in one pass",
    source: hello,
  },
  {
    id: "ray-marching",
    name: "Ray Marching",
    title:
      "Ray Marching: distance functions to primitives, antialiased only on the edges, in a second pass",
    source: rayMarching,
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
    id: "bloom",
    name: "Bloom",
    title:
      "Bloom: petals on a spiral, each as blurred as its edge is wide, press to focus",
    source: bloom,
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
  {
    id: "infinite-pong",
    name: "Infinite Pong",
    title: "Infinite Pong: each ball paints the board, a step is two passes",
    source: infinitePong,
  },
  {
    id: "black-hole",
    name: "Black Hole",
    title:
      "Black Hole: 16384 particles, each tile keeps the discs that reach it",
    source: blackHole,
  },
  {
    id: "spaced",
    name: "Spaced",
    title: "Spaced: a tunnel of jittered spheres, in one pass",
    source: spaced,
  },
  {
    id: "holofoil-dice",
    name: "Holofoil Dice",
    title: "Holofoil Dice: a die marched three times, once per channel",
    source: holofoilDice,
  },
  {
    id: "voxel-flow",
    name: "Voxel Flow",
    title:
      "Voxel Flow: a cube of voxels flows into itself, the scatter turned into a gather",
    source: voxelFlow,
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
