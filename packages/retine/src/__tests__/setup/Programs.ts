import fs from "fs";
import path from "path";

import { compile } from "../../compiler";
import { inline } from "../../inline";
import type { RenderContext } from "../../context";
import type { Manifest } from "../../layout";

interface Color {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** What a tile pass keeps for one tile: the element its pixels will render. */
export interface Tile {
  component: string;
  props: { drawings?: number[] };
}

/**
 * Compiles a program and loads its CPU half. `file` is relative to the
 * package. A module it imports from next to it is inlined, as the playground
 * does. Both halves are written to .retine/, to be read when a test fails,
 * at the program's own path: two programs of the same name (the playground's
 * hello and the documentation's) must not share a module, which an import
 * would load only once.
 */
export const load = async (file: string) => {
  const at = path.resolve(".", file);
  const { js, manifest } = compile(at, { source: inline(at) });
  const rel = path
    .relative(".", at)
    .replace(/^(\.\.\/)+/, "")
    .replace(/^\.retine\//, "");
  const out = path.resolve(".retine", rel.replace(/\.tsx?$/, ".mjs"));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, js);
  manifest.kernels.forEach((kernel, i) => {
    fs.writeFileSync(out.replace(/\.mjs$/, `.pass${i}.wgsl`), `${kernel.wgsl}\n`);
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const program: any = await import(out);
  return { program, manifest: manifest as Manifest, js };
};

/**
 * What the tests give the `render` of a program, at the `frame`th frame: a
 * 16:9 picture, 216 pixels high, 60 frames a second, and the pointer away.
 */
export const contextAt = (
  frame: number,
  mouse: RenderContext["mouse"] = { x: 0, y: 0, down: false },
): RenderContext => ({
  time: frame / 60,
  frame,
  mouse,
  width: 384,
  height: 216,
  scale: 216 / 1080,
});

/**
 * What `program` renders at its `frames`th frame, played as a page plays it,
 * in `out`: a pass is a thenable, which an async function would read back.
 * Each frame waits for the one before to finish on the GPU. Queued all at
 * once, hundreds of frames are more work than a slow GPU (CI's virtual one)
 * takes before it gives up the device, and the buffers of the frames before
 * are not recycled in between.
 */
export const play = async (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  program: { render: (context: any) => any },
  frames: number,
  context: (frame: number) => unknown = contextAt,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ out: any }> => {
  const { device } = globalThis as unknown as { device: GPUDevice };
  let out = program.render(context(0));
  for (let frame = 1; frame < frames; frame++) {
    await device.queue.onSubmittedWorkDone();
    out = program.render(context(frame));
  }
  return { out };
};

/** The colors a pass computed, as an 8-bit image. */
export const toImage = ({ width, height, values }: { width: number; height: number; values: unknown[] }) => {
  const data = new Uint8ClampedArray(width * height * 4);
  (values as Color[]).forEach(({ x, y, z, w }, i) => {
    data.set(
      [x, y, z, w].map((c) => Math.round(Math.min(Math.max(c, 0), 1) * 255)),
      i * 4,
    );
  });
  return { data, width, height };
};

/** How many of the two pictures' pixels are not exactly the same. */
export const differing = (a: unknown[], b: unknown[]) =>
  (a as Color[]).filter((c, i) => {
    const d = (b as Color[])[i];
    return c.x !== d.x || c.y !== d.y || c.z !== d.z || c.w !== d.w;
  }).length;

/**
 * A picture of what a tile pass kept, one square per tile: white where a tile
 * hands its pixels another component than `Drawings`, darker the more
 * drawings it kept. When no tile keeps drawings, a square is in the color of
 * its component, as the playground shows it.
 */
export const tileImage = ({ width, height, values }: { width: number; height: number; values: unknown[] }, scale = 8) => {
  const tiles = values as Tile[];
  const most = Math.max(1, ...tiles.map((tile) => tile.props.drawings?.length ?? 0));
  const drawn = tiles.some((tile) => tile.props.drawings !== undefined);
  const components = [...new Set(tiles.map((tile) => tile.component))].sort();
  const palette = [[37, 99, 235], [234, 179, 8], [22, 163, 74], [220, 38, 38]];
  const data = new Uint8ClampedArray(width * scale * height * scale * 4);
  for (let y = 0; y < height * scale; y++) {
    for (let x = 0; x < width * scale; x++) {
      const tile = tiles[Math.floor(y / scale) * width + Math.floor(x / scale)];
      const kept = tile.props.drawings?.length;
      const color = !drawn
        ? palette[components.indexOf(tile.component) % palette.length].map((c) => Math.round(c + (255 - c) * 0.35))
        : kept === undefined
          ? [255, 255, 255]
          : kept === 0
            ? [226, 232, 240]
            : [37, 99, 235].map((c) => Math.round(c + (255 - c) * (1 - kept / most) * 0.7));
      data.set([...color, 255], (y * width * scale + x) * 4);
    }
  }
  return { data, width: width * scale, height: height * scale };
};
