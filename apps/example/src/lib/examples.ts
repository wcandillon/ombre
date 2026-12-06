import blackHole from "../examples/black-hole.tsx?raw";
import buddhabrot from "../examples/buddhabrot.tsx?raw";
import coneMarch from "../examples/cone-march.tsx?raw";
import film from "../examples/film.tsx?raw";
import fluid from "../examples/fluid.tsx?raw";
import ghostedO from "../examples/ghosted-o.tsx?raw";
import hello from "../examples/hello.tsx?raw";
import jumpFlood from "../examples/jump-flood.tsx?raw";
import life from "../examples/life.tsx?raw";
import pick from "../examples/pick.tsx?raw";
import primitives from "../examples/primitives.tsx?raw";
import raymarch from "../examples/raymarch.tsx?raw";
import reactionDiffusion from "../examples/reaction-diffusion.tsx?raw";
import solar from "../examples/solar.tsx?raw";
import tiles from "../examples/tiles.tsx?raw";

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

export const examples: Example[] = [
  {
    id: "hello",
    name: "Hello World",
    title: "A closure, in one pass",
    source: hello,
  },
  {
    id: "tiles",
    name: "Tiles",
    title: "Two passes: tiles, then pixels",
    source: tiles,
  },
  {
    id: "pick",
    name: "Pick",
    title: "A tile picks its component",
    source: pick,
  },
  {
    id: "raymarch",
    name: "Ray marching",
    title: "Ray marching: solids as closures",
    source: raymarch,
  },
  {
    id: "cone-march",
    name: "Cone marching",
    title: "Ray marching in two passes: a cone per tile",
    source: coneMarch,
  },
  {
    id: "life",
    name: "Game of Life",
    title: "Game of Life: a pass per generation",
    source: life,
  },
  {
    id: "reaction-diffusion",
    name: "Reaction-diffusion",
    title: "Reaction-diffusion: twelve passes per frame",
    source: reactionDiffusion,
  },
  {
    id: "jump-flood",
    name: "Jump flooding",
    title: "Jump flooding: nine passes, one kernel",
    source: jumpFlood,
  },
  {
    id: "fluid",
    name: "Fluid",
    title: "Fluid: twenty-five passes per frame",
    source: fluid,
  },
  {
    id: "film",
    name: "Film membranes",
    title: "Film membranes: 4096 particles, drag to orbit",
    source: film,
  },
  {
    id: "solar",
    name: "Solar",
    title: "Solar: a glow over noise, in one pass",
    source: solar,
  },
  {
    id: "ghosted-o",
    name: "Ghosted O",
    title: "Ghosted O: a ring blurred in closed form",
    source: ghostedO,
  },
  {
    id: "primitives",
    name: "Primitives",
    title: "Primitives: twenty-two solids, shadows and occlusion",
    source: primitives,
  },
  {
    id: "buddhabrot",
    name: "Buddhabrot",
    title: "Buddhabrot: orbits sorted by pixel, no atomics",
    source: buddhabrot,
  },
  {
    id: "black-hole",
    name: "Black hole",
    title: "Black hole: particles in curved space, drag to orbit",
    source: blackHole,
  },
];

/** The name of an example in its link: "Hello World" is `hello-world`. */
const slug = ({ name }: Example) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** The link to an example: `/examples/<its name>`. */
export const linkTo = (example: Example) => `/examples/${slug(example)}`;

/**
 * The example a URL names: `/examples/<name>`, or an older `?example=<id>`.
 * The first one otherwise.
 */
export const linked = ({ pathname, search }: Location) => {
  const [, folder, name] = pathname.split("/");
  const id = new URLSearchParams(search).get("example");
  return (
    examples.find(
      (example) =>
        (folder === "examples" || folder === "example") &&
        slug(example) === name,
    ) ??
    examples.find((example) => example.id === id) ??
    examples[0]
  );
};
