import { checkImageData } from "./setup/PngUtils";
import { load, toImage } from "./setup/Programs";

// The programs of the playground (apps/example), run here for a number of
// frames. A simulation keeps its state from one frame to the next, so its
// picture is the one after that many steps.
const EXAMPLES: [id: string, frames: number][] = [
  ["hello", 1],
  ["tiles", 30],
  ["pick", 1],
  ["raymarch", 1],
  ["cone-march", 1],
  ["life", 60],
  ["reaction-diffusion", 120],
  ["jump-flood", 1],
  ["fluid", 90],
  ["film", 60],
];

test.each(EXAMPLES)("%s", async (id, frames) => {
  const { program } = await load(`../../apps/example/src/examples/${id}.tsx`);
  let out = program.render(0);
  for (let frame = 1; frame < frames; frame++) {
    out = program.render(frame / 60);
  }
  const image = typeof out.then === "function" ? out : out.image;
  await checkImageData(toImage(await image), `snapshots/examples/${id}.png`);
});
