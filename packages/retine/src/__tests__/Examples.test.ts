import { checkImageData } from "./setup/PngUtils";
import { contextAt, load, toImage } from "./setup/Programs";

// The programs of the playground (apps/example), run here for a number of
// frames. A simulation keeps its state from one frame to the next, so its
// picture is the one after that many steps.
const EXAMPLES: [id: string, frames: number][] = [
  ["hello", 1],
  ["four-flowers", 1],
  ["misprint", 1],
  ["echoes", 1],
  ["stickers", 1],
  ["garden", 1],
  ["wildflowers", 1],
  ["meadow", 1],
  ["bouquet", 1],
  ["focus", 1],
  ["paper-flowers", 1],
  ["pond", 120],
  // Forked from compute.toys.
  ["infinite-pong", 120],
  ["black-hole", 30],
  ["spaced", 1],
  ["holofoil-dice", 1],
  ["voxel-flow", 30],
  // Forked from Shadertoy.
  ["ray-marching", 1],
];

test.each(EXAMPLES)("%s", async (id, frames) => {
  const { program } = await load(`../../apps/example/src/examples/${id}.tsx`);
  let out = program.render(contextAt(0));
  for (let frame = 1; frame < frames; frame++) {
    out = program.render(contextAt(frame));
  }
  // One pass, or an object of passes: the picture is the one called "Final
  // result", or else the first one.
  const image = typeof out.then === "function" ? out : (out["Final result"] ?? Object.values(out)[0]);
  await checkImageData(toImage(await image), `snapshots/examples/${id}.png`);
}, 120_000);
