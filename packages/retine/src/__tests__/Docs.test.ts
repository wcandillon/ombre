import { checkImageData } from "./setup/PngUtils";
import { load, tileImage, toImage } from "./setup/Programs";

// The pictures of the documentation (apps/docs/public/images): the programs of
// the playground, larger than their snapshots, and the four flowers of the home
// page, each of which shows until its program runs. They are baselines like any other: a
// change to a program that changes its picture fails here until they are
// written again, with UPDATE_SNAPSHOT=1.

const IMAGES = "../../apps/docs/public/images";

const EXAMPLES: [id: string, frames: number][] = [
  ["hello", 1],
  ["four-flowers", 1],
  ["misprint", 1],
  ["echoes", 1],
  ["stickers", 1],
  ["garden", 1],
  ["wildflowers", 1],
  ["meadow", 1],
  ["paper-flowers", 1],
  ["pond", 120],
];

const context = (frame: number, width: number, height: number) => ({
  time: frame / 60,
  frame,
  mouse: { x: 0, y: 0, down: false },
  width,
  height,
  scale: height / 1080,
});

test.each(EXAMPLES)("%s", async (id, frames) => {
  const { program } = await load(`../../apps/example/src/examples/${id}.tsx`);
  let out = program.render(context(0, 960, 540));
  for (let frame = 1; frame < frames; frame++) {
    out = program.render(context(frame, 960, 540));
  }
  // One pass, or an object of passes: each one is a picture.
  const passes: [string, PromiseLike<never>][] =
    typeof out.then === "function" ? [["", out]] : Object.entries(out);
  for (const [i, [, pass]] of passes.entries()) {
    const result = await pass;
    // A pass of elements is shown one square per tile: what it kept.
    if ((result as { data?: unknown }).data === undefined) {
      await checkImageData(tileImage(result), `${IMAGES}/examples/${id}-tiles.png`);
    } else {
      await checkImageData(toImage(result), `${IMAGES}/examples/${i === 0 ? id : `${id}-${i + 1}`}.png`);
    }
  }
}, 120_000);

// The programs a page of the documentation runs in a playground, from
// apps/docs/programs: what each shows until it runs.
test.each(["hello"])("the program %s of the documentation", async (id) => {
  const { program } = await load(`../../apps/docs/programs/${id}.tsx`);
  const image = toImage(await program.render(context(0, 960, 540)));
  await checkImageData(image, `${IMAGES}/programs/${id}.png`);
}, 120_000);

test.each([0, 1, 2, 3])("the flower %i of the home page", async (flower) => {
  const { program } = await load("../../apps/docs/programs/hero.tsx");
  const image = toImage(
    await program.render({ ...context(0, 900, 900), flower }),
  );
  // The program draws premultiplied colors, as the canvas wants them; a PNG
  // wants them straight.
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    if (alpha > 0) {
      for (let c = 0; c < 3; c++) {
        data[i + c] = Math.round(data[i + c] / alpha);
      }
    }
  }
  await checkImageData(image, `${IMAGES}/hero-${flower}.png`);
}, 120_000);
