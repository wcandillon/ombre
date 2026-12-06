// The debug view: every pass of a frame, read back and drawn side by side.
//
// A pass can compute anything: colors, numbers, vectors, elements. Numbers and
// vectors are drawn as colors, each component stretched to the range it spans
// in this pass, unless it already sits in [0, 1]. Elements and closures get a
// color per component.

interface Result {
  width: number;
  height: number;
  values: unknown[];
  data?: Float32Array;
}

/** A pass of the frame, read back. */
export interface PassPicture {
  /** Which kernel of the program it ran: its WGSL is that tab. */
  kernel: number;
  result: Result;
}

const PALETTE = [
  [37, 99, 235],
  [234, 179, 8],
  [22, 163, 74],
  [220, 38, 38],
  [147, 51, 234],
  [14, 165, 233],
];

/** The cells as floats, `channels` per cell, when they are numbers or vectors. */
const floats = ({
  width,
  height,
  values,
  data,
}: Result): { cells: Float32Array; channels: number } | undefined => {
  const count = width * height;
  if (data && data.length % count === 0) {
    return { cells: data, channels: data.length / count };
  }
  const first = values[0];
  if (typeof first === "number") {
    return { cells: Float32Array.from(values as number[]), channels: 1 };
  }
  const keys = ["x", "y", "z", "w"].filter(
    (key) => typeof (first as Record<string, unknown>)?.[key] === "number",
  );
  if (keys.length === 0) {
    return undefined;
  }
  const cells = new Float32Array(count * keys.length);
  (values as Record<string, number>[]).forEach((value, i) =>
    keys.forEach((key, c) => (cells[i * keys.length + c] = value[key])),
  );
  return { cells, channels: keys.length };
};

/** The range of each component, over the finite values. */
const ranges = (cells: Float32Array, channels: number) =>
  Array.from({ length: channels }, (_, c) => {
    let [low, high] = [Infinity, -Infinity];
    for (let i = c; i < cells.length; i += channels) {
      if (Number.isFinite(cells[i])) {
        low = Math.min(low, cells[i]);
        high = Math.max(high, cells[i]);
      }
    }
    return low > high ? [0, 0] : [low, high];
  });

const format = (n: number) =>
  Math.abs(n) >= 1e4 || (n !== 0 && Math.abs(n) < 1e-3)
    ? n.toExponential(1)
    : String(Number(n.toFixed(3)));

/** The pass as an image, and a line that says what it holds. */
const draw = (
  result: Result,
): { pixels: Uint8ClampedArray<ArrayBuffer>; about: string } => {
  const { width, height, values } = result;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const read = floats(result);
  if (!read) {
    // Elements or closures: one color per component, or per closure kind.
    const kinds: string[] = [];
    values.forEach((value, i) => {
      const record = value as { component?: string; $closure?: number } | null;
      const kind = record?.component ?? String(record?.$closure ?? "none");
      if (!kinds.includes(kind)) {
        kinds.push(kind);
      }
      const color = PALETTE[kinds.indexOf(kind) % PALETTE.length];
      pixels.set([...color, 255], i * 4);
    });
    return { pixels, about: kinds.join(", ") };
  }
  const { cells, channels } = read;
  const spans = ranges(cells, channels);
  // A vec4 whose components all sit in [0, 1] is a color: drawn as it is.
  const stretch = spans.map(([low, high]) => low < 0 || high > 1);
  const shown = Math.min(channels, 3);
  for (let i = 0; i < width * height; i++) {
    const rgb = [0, 0, 0].map((_, c) => {
      if (c >= shown) {
        return 0;
      }
      const v = cells[i * channels + c];
      const [low, high] = spans[c];
      let t = v;
      if (stretch[c]) {
        t = high > low ? (v - low) / (high - low) : 0.5;
      }
      return Number.isFinite(t) ? t * 255 : 0;
    });
    pixels.set(
      channels === 1 ? [rgb[0], rgb[0], rgb[0], 255] : [...rgb, 255],
      i * 4,
    );
  }
  const about = spans
    .map(([low, high], c) => `${"xyzw"[c]} ${format(low)}…${format(high)}`)
    .join("  ");
  return { pixels, about };
};

/** The side of the largest squares that fit `count` of them in the box, and how many per row. */
const fit = (box: HTMLElement, count: number) => {
  const gap = 12;
  const caption = 34;
  const [width, height] = [
    box.clientWidth - 2 * gap,
    box.clientHeight - 2 * gap,
  ];
  let best = { side: 0, columns: 1 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const side = Math.floor(
      Math.min(
        (width - gap * (columns - 1)) / columns,
        (height - gap * (rows - 1)) / rows - caption,
      ),
    );
    if (side > best.side) {
      best = { side, columns };
    }
  }
  // Too many to fit: the grid scrolls rather than shrinking to nothing.
  return { ...best, side: Math.max(best.side, 96) };
};

/**
 * Draws the passes in `box`, one figure each, reusing the ones of the frame
 * before. Clicking a pass calls `pick` with its kernel.
 */
export const paintPasses = (
  box: HTMLElement,
  passes: PassPicture[],
  pick: (kernel: number) => void,
) => {
  while (box.children.length > passes.length) {
    box.lastElementChild!.remove();
  }
  while (box.children.length < passes.length) {
    const figure = document.createElement("figure");
    figure.append(
      document.createElement("canvas"),
      document.createElement("figcaption"),
    );
    box.append(figure);
  }
  const { side, columns } = fit(box, passes.length);
  box.style.gridTemplateColumns = `repeat(${columns}, ${side}px)`;
  passes.forEach(({ kernel, result }, i) => {
    const figure = box.children[i] as HTMLElement;
    const canvas = figure.querySelector("canvas")!;
    const caption = figure.querySelector("figcaption")!;
    const { pixels, about } = draw(result);
    canvas.width = result.width;
    canvas.height = result.height;
    canvas.style.width = canvas.style.height = `${side}px`;
    canvas
      .getContext("2d")!
      .putImageData(new ImageData(pixels, result.width, result.height), 0, 0);
    canvas.onclick = () => pick(kernel);
    caption.innerHTML = "";
    const title = document.createElement("strong");
    title.textContent = `${i + 1}. Pass ${kernel + 1} (${result.width}×${result.height})`;
    const range = document.createElement("span");
    range.textContent = about;
    caption.append(title, range);
    caption.title = about;
  });
};
