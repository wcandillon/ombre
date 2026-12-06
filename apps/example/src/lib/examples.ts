import coneMarch from "../examples/cone-march.tsx?raw";
import film from "../examples/film.tsx?raw";
import fluid from "../examples/fluid.tsx?raw";
import hello from "../examples/hello.tsx?raw";
import jumpFlood from "../examples/jump-flood.tsx?raw";
import life from "../examples/life.tsx?raw";
import pick from "../examples/pick.tsx?raw";
import raymarch from "../examples/raymarch.tsx?raw";
import reactionDiffusion from "../examples/reaction-diffusion.tsx?raw";
import tiles from "../examples/tiles.tsx?raw";

export interface Example {
  id: string;
  title: string;
  /** The text of the program: the playground compiles it as you edit it. */
  source: string;
}

export const examples: Example[] = [
  { id: "hello", title: "A closure, in one pass", source: hello },
  { id: "tiles", title: "Two passes: tiles, then pixels", source: tiles },
  { id: "pick", title: "A tile picks its component", source: pick },
  {
    id: "raymarch",
    title: "Ray marching: solids as closures",
    source: raymarch,
  },
  {
    id: "cone-march",
    title: "Ray marching in two passes: a cone per tile",
    source: coneMarch,
  },
  { id: "life", title: "Game of Life: a pass per generation", source: life },
  {
    id: "reaction-diffusion",
    title: "Reaction-diffusion: twelve passes per frame",
    source: reactionDiffusion,
  },
  {
    id: "jump-flood",
    title: "Jump flooding: nine passes, one kernel",
    source: jumpFlood,
  },
  { id: "fluid", title: "Fluid: twenty-five passes per frame", source: fluid },
  {
    id: "film",
    title: "Film membranes: 4096 particles, drag to orbit",
    source: film,
  },
];
