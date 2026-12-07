import sharp from "sharp";
import { contextAt, load, toImage } from "./setup/Programs";
test("debug", async () => {
  const { program } = await load(`../../apps/example/src/examples/black-hole.tsx`);
  for (let f = 0; f < 400; f++) program.render(contextAt(f));
  const ys = (process.env.YS ?? "0.38,0.41,0.44,0.47").split(",").map(Number);
  const X = Number(process.env.X ?? 0.1);
  const tiles: Buffer[] = [await sharp("/private/tmp/claude-501/s/539467987622/scratchpad/thumbs/2386.jpg").extract({ left: 70, top: 0, width: 180, height: 180 }).resize(256, 256).png().toBuffer()];
  for (const y of ys) {
    const img = toImage(await program.render(contextAt(0, { x: X * 1920, y: y * 1080, down: true })));
    const v = img.data; let m = 0; for (let i = 0; i < v.length; i += 4) m += v[i] + v[i + 1] + v[i + 2];
    console.log(y, "mean", m / (v.length / 4) / 3 / 255);
    tiles.push(await sharp(Buffer.from(img.data.buffer), { raw: { width: 256, height: 256, channels: 4 } }).png().toBuffer());
  }
  await sharp({ create: { width: 256 * tiles.length, height: 256, channels: 4, background: "#000" } })
    .composite(tiles.map((input, i) => ({ input, left: i * 256, top: 0 })))
    .png().toFile("/private/tmp/claude-501/s/539467987622/scratchpad/bh-angles.png");
});
