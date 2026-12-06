import { checkImageData } from "./setup/PngUtils";
import { load, toImage } from "./setup/Programs";

// The port of a compute.toys shader, run here for a number of frames.
const EXAMPLES: [id: string, frames: number][] = [["black-hole", 600]];

test.each(EXAMPLES)("%s", async (id, frames) => {
  const { program } = await load(`../../apps/example/src/examples/${id}.tsx`);
  let out = program.render(0);
  for (let frame = 1; frame < frames; frame++) {
    out = program.render(frame / 60);
  }
  const image = typeof out.then === "function" ? out : out.image;
  await checkImageData(toImage(await image), `snapshots/examples/${id}.png`);
});
