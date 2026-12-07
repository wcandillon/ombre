import { checkImageData } from "./setup/PngUtils";
import { contextAt, load, toImage } from "./setup/Programs";

// The port of a compute.toys shader, run here for a number of frames.
const EXAMPLES: [id: string, frames: number][] = [["black-hole", 600]];

test.each(EXAMPLES)("%s", async (id, frames) => {
  const { program } = await load(`../../apps/example/src/examples/${id}.tsx`);
  let out = program.render(contextAt(0));
  for (let frame = 1; frame < frames; frame++) {
    out = program.render(contextAt(frame));
  }
  const image = typeof out.then === "function" ? out : out.image;
  await checkImageData(toImage(await image), `snapshots/examples/${id}.png`);
  // Black hole plays 600 frames: it takes longer than the 5 seconds of a test.
}, 120_000);
