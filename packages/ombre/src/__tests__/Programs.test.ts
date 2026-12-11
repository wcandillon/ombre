import { checkImageData } from "./setup/PngUtils";
import { load, play, toImage } from "./setup/Programs";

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
  ["de-jong", 12],
  ["infinite-pong", 600],
  ["iris", 1],
];

// The pictures that each GPU draws a little differently. De Jong's attractor
// iterates sin and cos, which each GPU computes a little differently: its
// picture is as many points spread a little differently, which a threshold of
// 0.01 sees and 0.05 does not.
const THRESHOLDS: Record<string, number> = { "de-jong": 0.05 };

// Two parameters, as many as a row has: with one more, jest would pass it a
// `done` callback and wait for it.
test.each(PROGRAMS)("%s", async (id, frames) => {
  const { program } = await load(`src/__tests__/programs/${id}.tsx`);
  const { out } = await play(program, frames);
  // One pass, or an object of passes: the first one is the picture.
  const image = typeof out.then === "function" ? out : Object.values(out)[0];
  const threshold = THRESHOLDS[id];
  await checkImageData(
    toImage(await image),
    `snapshots/programs/${id}.png`,
    threshold === undefined ? {} : { threshold },
  );
  // Infinite pong plays 600 frames: it takes longer than the 5 seconds of a test.
}, 120_000);
