import type { ReactNode } from "react";

/**
 * The frame and the vocabulary of the diagrams of the docs, in the style of
 * the diagrams of wcandillon.dev and of its videos: one blue and one gray,
 * which both read on the light and the dark page, so a diagram has no
 * background of its own.
 *
 * The GPU is solid blue, the CPU a blue outline, and what is neither (a
 * module, the compiler, the runtime, a host) a gray outline. A dashed outline
 * is an opportunity, not built. Arrows are gray, and what is written along
 * one is code.
 */
const STROKE = 1.5;
const RADIUS = 8;
/** The length of an arrowhead, and its width. */
const ARROW = 8;

const CSS = `
.rd-figure { margin: 1.75rem 0; }
.rd-figure svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
  --rd-blue: #4e8fdb;
  --rd-gray: #a0a0a4;
  --rd-tint: rgba(78, 143, 219, 0.16);
  --rd-fg: var(--color-fd-foreground);
  --rd-muted: var(--color-fd-muted-foreground);
}
.rd-figure figcaption {
  margin-top: 0.75rem;
  font-size: 0.8125rem;
  line-height: 1.25rem;
  color: var(--color-fd-muted-foreground);
  text-align: center;
}
.rd-figure text { fill: var(--rd-fg); font-size: 13px; white-space: pre; }
.rd-figure .rd-t { font-weight: 600; letter-spacing: -0.01em; }
.rd-figure .rd-s { fill: var(--rd-muted); font-size: 12px; font-weight: 500; }
.rd-figure .rd-m { font-family: var(--font-mono, ui-monospace, monospace); font-size: 11.5px; letter-spacing: 0; }
.rd-figure .rd-c { fill: var(--rd-muted); font-family: var(--font-mono, ui-monospace, monospace); font-size: 12px; font-weight: 600; }
.rd-figure .rd-solid { fill: var(--rd-blue); }
.rd-figure .rd-tint { fill: var(--rd-tint); }
.rd-figure .rd-on text { fill: #ffffff; }
.rd-figure .rd-on .rd-s { fill: rgba(255, 255, 255, 0.82); }
.rd-figure .rd-on .rd-row { fill: rgba(255, 255, 255, 0.14); }
.rd-figure .rd-outline { fill: none; stroke: var(--rd-gray); stroke-width: ${STROKE}; }
.rd-figure .rd-outline.rd-cpu { stroke: var(--rd-blue); }
.rd-figure .rd-dash { stroke-dasharray: 4 5; }
.rd-figure .rd-line { fill: none; stroke: var(--rd-gray); stroke-width: ${STROKE}; stroke-linecap: round; stroke-linejoin: round; }
.rd-figure .rd-head { fill: var(--rd-gray); }
.rd-figure .rd-dot { fill: var(--rd-gray); }
.rd-figure .rd-cell { fill: var(--rd-blue); }
.rd-figure .rd-pick { fill: none; stroke: var(--rd-fg); stroke-width: 1.5; }
`;

/** A diagram, with its caption. */
export function Figure({
  viewBox,
  label,
  caption,
  children,
}: {
  viewBox: string;
  /** What the picture shows, for readers who cannot see it. */
  label: string;
  caption: ReactNode;
  children: ReactNode;
}) {
  return (
    <figure className="rd-figure not-prose">
      <style href="rd-diagrams" precedence="default">
        {CSS}
      </style>
      <svg viewBox={viewBox} role="img" aria-label={label}>
        {children}
      </svg>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export type Tone = "cpu" | "gpu" | "plain";

/**
 * A rounded box, and what is written in it: solid blue for the GPU, a blue
 * outline for the CPU, a gray one otherwise. `dashed` marks what is not
 * built: always an outline.
 */
export function Box({
  x,
  y,
  w,
  h,
  tone = "plain",
  dashed = false,
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  tone?: Tone;
  dashed?: boolean;
  children?: ReactNode;
}) {
  if (tone === "gpu" && !dashed) {
    return (
      <g className="rd-on">
        <rect
          className="rd-solid"
          x={x}
          y={y}
          width={w}
          height={h}
          rx={RADIUS}
        />
        {children}
      </g>
    );
  }
  const classes = ["rd-outline"];
  if (tone !== "plain") {
    classes.push("rd-cpu");
  }
  if (dashed) {
    classes.push("rd-dash");
  }
  // The stroke stays inside the bounds of the box, like a CSS border.
  return (
    <g>
      <rect
        className={classes.join(" ")}
        x={x + STROKE / 2}
        y={y + STROKE / 2}
        width={w - STROKE}
        height={h - STROKE}
        rx={RADIUS - STROKE / 2}
      />
      {children}
    </g>
  );
}

type Point = readonly [number, number];

const path = (points: readonly Point[]) =>
  points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" ");

/** A line through `points`, of horizontal and vertical segments. */
export function Line({
  points,
  dashed = false,
}: {
  points: readonly Point[];
  dashed?: boolean;
}) {
  return (
    <path className={dashed ? "rd-line rd-dash" : "rd-line"} d={path(points)} />
  );
}

/** A line through `points`, whose arrowhead ends exactly on the last one. */
export function Arrow({
  points,
  dashed = false,
}: {
  points: readonly Point[];
  dashed?: boolean;
}) {
  const [x2, y2] = points[points.length - 1];
  const [x1, y1] = points[points.length - 2];
  const length = Math.hypot(x2 - x1, y2 - y1);
  const ux = (x2 - x1) / length;
  const uy = (y2 - y1) / length;
  // Where the head starts: the line stops there.
  const bx = x2 - ux * ARROW;
  const by = y2 - uy * ARROW;
  const half = ARROW / 2;
  return (
    <g>
      <Line points={[...points.slice(0, -1), [bx, by]]} dashed={dashed} />
      <polygon
        className="rd-head"
        points={`${x2},${y2} ${bx - uy * half},${by + ux * half} ${bx + uy * half},${by - ux * half}`}
      />
    </g>
  );
}

/** The two-line legend: solid is today, dashed is an opportunity. */
export function Legend({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <Line
        points={[
          [x, y],
          [x + 28, y],
        ]}
      />
      <text className="rd-s" x={x + 36} y={y + 4}>
        exists today
      </text>
      <Line
        points={[
          [x + 130, y],
          [x + 158, y],
        ]}
        dashed
      />
      <text className="rd-s" x={x + 166} y={y + 4}>
        opportunity, not built
      </text>
    </g>
  );
}
