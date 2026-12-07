// TEMPORARY: renders an example at given times to PNGs outside the repo.
// Not part of the suite: it only runs when RENDER_ID is set. Delete me.
import fs from "fs";
import path from "path";

import sharp from "sharp";

import { load, tileImage, toImage } from "./setup/Programs";

const id = process.env.RENDER_ID;
const times = (process.env.RENDER_TIMES ?? "0").split(",").map(Number);
const width = Number(process.env.RENDER_W ?? 960);
const height = Number(process.env.RENDER_H ?? 540);
const out = process.env.RENDER_OUT ?? "/tmp";
const mouse = process.env.RENDER_MOUSE?.split(",").map(Number);
const stats = !!process.env.RENDER_STATS;

(id ? test : test.skip)("render", async () => {
  const { program } = await load(`../../apps/example/src/examples/${id}.tsx`);
  fs.mkdirSync(out, { recursive: true });
  let frame = 0;
  for (const time of times) {
    const started = Date.now();
    const result = program.render({
      time,
      frame: frame++,
      mouse: mouse ? { x: mouse[0], y: mouse[1], down: true } : { x: 0, y: 0, down: false },
      width,
      height,
      scale: height / 1080,
    });
    const passes: [string, PromiseLike<never>][] =
      typeof result.then === "function" ? [["", result]] : Object.entries(result);
    for (const [i, [, pass]] of passes.entries()) {
      const value = (await pass) as { width: number; height: number; values: unknown[]; data?: unknown };
      const tiles = value.data === undefined;
      const image = tiles ? tileImage(value, 4) : toImage(value);
      const file = path.join(out, `${id}-${String(time).replace(".", "_")}${i === 0 ? "" : tiles ? "-tiles" : `-${i + 1}`}.png`);
      await sharp(Buffer.from(image.data.buffer), { raw: { width: image.width, height: image.height, channels: 4 } })
        .png()
        .toFile(file);
      if (tiles && stats) {
        const kept = (value.values as { component: string; props: Record<string, unknown> }[]).map((tile) => {
          const lists = Object.values(tile.props).filter((prop) => Array.isArray(prop)) as unknown[][];
          return { component: tile.component, kept: lists.length > 0 ? lists[0].length : -1 };
        });
        const by: Record<string, number> = {};
        kept.forEach(({ component }) => (by[component] = (by[component] ?? 0) + 1));
        const lists = kept.filter((tile) => tile.kept >= 0).map((tile) => tile.kept);
        // eslint-disable-next-line no-console
        console.log(
          `t=${time} tiles=${kept.length} ${JSON.stringify(by)} mean=${(lists.reduce((a, b) => a + b, 0) / Math.max(lists.length, 1)).toFixed(2)} max=${Math.max(0, ...lists)}`,
        );
      }
    }
    // eslint-disable-next-line no-console
    console.log(`t=${time}: ${Date.now() - started} ms`);
  }
}, 600_000);
