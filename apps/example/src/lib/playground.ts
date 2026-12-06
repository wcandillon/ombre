// What the page does with a program: have it compiled, load its CPU half, and
// call its `render` every frame.

import { paintPasses, type PassPicture } from "./passes";

/** What the dev server answers to /compile. */
export interface Compiled {
  /** The CPU half: an ES module. */
  js: string;
  /** The URL the program imports the language from. */
  runtime: string;
  /** The GPU half: one WGSL module per pass. */
  kernels: { wgsl: string; width: number; height: number }[];
}

interface Result {
  width: number;
  height: number;
  values: unknown[];
}

/** What a tile pass keeps for a tile: the element its pixels render. */
interface TileElement {
  component: string;
  props: { drawings?: number[] };
}

export interface Stats {
  modules: number;
  dispatches: number;
}

export const compileSource = async (source: string): Promise<Compiled> => {
  const response = await fetch("/compile", { method: "POST", body: source });
  const answer = await response.json();
  if (answer.error) {
    throw new Error(answer.error);
  }
  return answer;
};

let devicePromise: Promise<GPUDevice> | undefined;

const getDevice = () =>
  (devicePromise ??= (async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) {
      throw new Error("WebGPU is not available in this browser");
    }
    return adapter.requestDevice();
  })());

/** The pointer over the picture, in its pixels, from the top left. */
export interface Mouse {
  x: number;
  y: number;
  down: boolean;
}

/** Where the debug view draws every pass of a frame, and what a click on one does. */
export interface Debug {
  passes: HTMLElement;
  pick: (kernel: number) => void;
}

export interface Program {
  /**
   * Draws one frame. Resolves once it is on the canvases. With `debug`, every
   * pass of the frame is read back and drawn, instead of the last one only.
   */
  frame: (time: number, mouse: Mouse, debug?: Debug) => Promise<void>;
  stats: () => Stats;
}

interface Picture extends Result {
  /** The colors as the GPU wrote them: four floats per cell. */
  data?: Float32Array;
}

const paint = (canvas: HTMLCanvasElement, { width, height, data }: Picture) => {
  if (!data || data.length !== width * height * 4) {
    throw new Error("the picture of a program is a grid of vec4 colors");
  }
  canvas.width = width;
  canvas.height = height;
  const pixels = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i++) {
    pixels[i] = data[i] * 255;
  }
  canvas
    .getContext("2d")!
    .putImageData(new ImageData(pixels, width, height), 0, 0);
};

const PALETTE = [
  [37, 99, 235],
  [234, 179, 8],
  [22, 163, 74],
  [220, 38, 38],
];

/**
 * One square per tile, in the color of the component the tile handed its
 * pixels. When that component got a list of drawings, the more it holds, the
 * darker the square.
 */
const paintTiles = (
  canvas: HTMLCanvasElement,
  { width, height, values }: Result,
) => {
  const tiles = values as TileElement[];
  const components = [...new Set(tiles.map((tile) => tile.component))].sort();
  const most = Math.max(
    1,
    ...tiles.map((tile) => tile.props.drawings?.length ?? 0),
  );
  canvas.width = width;
  canvas.height = height;
  const pixels = new Uint8ClampedArray(width * height * 4);
  tiles.forEach((tile, i) => {
    const color = PALETTE[components.indexOf(tile.component) % PALETTE.length];
    const kept = tile.props.drawings?.length;
    const light = kept === undefined ? 0.35 : 0.9 - 0.75 * (kept / most);
    pixels.set([...color.map((c) => c + (255 - c) * light), 255], i * 4);
  });
  canvas
    .getContext("2d")!
    .putImageData(new ImageData(pixels, width, height), 0, 0);
};

const isGrid = (value: unknown): value is PromiseLike<Result> =>
  typeof (value as PromiseLike<Result> | undefined)?.then === "function";

/**
 * Loads the CPU half of a compiled program. It is an ES module, imported from
 * a blob; the language it imports is the one this page configures.
 */
export const loadProgram = async (
  compiled: Compiled,
  image: HTMLCanvasElement,
  tiles: HTMLCanvasElement,
): Promise<Program> => {
  const runtime = await import(/* @vite-ignore */ compiled.runtime);
  runtime.configure({ device: await getDevice() });
  const url = URL.createObjectURL(
    new Blob([compiled.js], { type: "text/javascript" }),
  );
  const program = await import(/* @vite-ignore */ url).finally(() =>
    URL.revokeObjectURL(url),
  );
  if (typeof program.render !== "function") {
    throw new Error("a playground program exports `render(time, mouse)`");
  }
  return {
    frame: async (time, mouse, debug) => {
      const traced: { kernel: number; grid: PromiseLike<Result> }[] = [];
      runtime.trace.passes = debug ? traced : undefined;
      let out;
      try {
        out = program.render(time, { ...mouse });
      } finally {
        runtime.trace.passes = undefined;
      }
      if (debug) {
        const passes: PassPicture[] = await Promise.all(
          traced.map(async ({ kernel, grid }) => ({
            kernel,
            result: await grid,
          })),
        );
        paintPasses(debug.passes, passes, debug.pick);
        return;
      }
      const grids: { image: PromiseLike<Result>; tiles?: PromiseLike<Result> } =
        isGrid(out) ? { image: out } : out;
      paint(image, await grids.image);
      tiles.hidden = !grids.tiles;
      if (grids.tiles) {
        paintTiles(tiles, await grids.tiles);
      }
    },
    stats: () => ({ ...runtime.stats }),
  };
};
