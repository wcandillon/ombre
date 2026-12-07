import { checkImageData } from "./setup/PngUtils";
import { contextAt, load, toImage } from "./setup/Programs";

// Larger programs, which were the first examples of the playground: tile
// binning, ray marching, simulations, splatting. They are kept here, run for a
// number of frames, for what they exercise. A simulation keeps its state from
// one frame to the next, so its picture is the one after that many steps.
const PROGRAMS: [id: string, frames: number][] = [
  ["tiles", 30],
  ["pick", 1],
  ["cone-march", 1],
  ["reaction-diffusion", 120],
  ["jump-flood", 1],
  ["fluid", 90],
  ["film", 60],
  ["solar", 1],
  ["ghosted-o", 19],
  ["primitives", 1],
  ["buddhabrot", 30],
  ["black-hole", 600],
  ["de-jong", 12],
  ["infinite-pong", 600],
  ["iris", 1],
];

test.each(PROGRAMS)("%s", async (id, frames) => {
  const { program } = await load(`src/__tests__/programs/${id}.tsx`);
  let out = program.render(contextAt(0));
  for (let frame = 1; frame < frames; frame++) {
    out = program.render(contextAt(frame));
  }
  // One pass, or an object of passes: the first one is the picture.
  const image = typeof out.then === "function" ? out : Object.values(out)[0];
  await checkImageData(toImage(await image), `snapshots/programs/${id}.png`);
  // Black hole plays 600 frames: it takes longer than the 5 seconds of a test.
}, 120_000);
