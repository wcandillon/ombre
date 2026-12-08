import { checkImageData } from "./setup/PngUtils";
import { load, play, toImage } from "./setup/Programs";

// The port of a compute.toys shader, run here for a number of frames.
const EXAMPLES: [id: string, frames: number][] = [["black-hole", 600]];

test.each(EXAMPLES)("%s", async (id, frames) => {
  const { program } = await load(`src/__tests__/programs/${id}.tsx`);
  const { out } = await play(program, frames);
  const image = typeof out.then === "function" ? out : out.image;
  await checkImageData(toImage(await image), `snapshots/programs/${id}.png`);
  // Black hole plays 600 frames: it takes longer than the 5 seconds of a test.
}, 120_000);
