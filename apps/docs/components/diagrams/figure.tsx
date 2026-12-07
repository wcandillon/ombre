import type { ReactNode } from "react";

/**
 * The frame and the vocabulary of the diagrams of the docs: a card around an
 * SVG, a caption under it, and a few shapes that take their colors from the
 * theme, so a diagram follows the light and dark modes.
 *
 * Two hues mean the same thing in every diagram: blue is the CPU, amber is
 * the GPU. A solid outline is something that exists today; a dashed one is
 * an opportunity, not built.
 */
const CSS = `
.rd-figure { margin: 1.75rem 0; }
.rd-figure .rd-card {
  border: 1px solid var(--color-fd-border);
  border-radius: 0.75rem;
  background: var(--color-fd-card);
  padding: 0.75rem;
}
.rd-figure svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
  --rd-cpu: #2563eb;
  --rd-gpu: #c2610c;
  --rd-fg: var(--color-fd-foreground);
  --rd-muted: var(--color-fd-muted-foreground);
  --rd-rule: color-mix(in oklab, var(--color-fd-foreground) 24%, transparent);
  --rd-bg: var(--color-fd-background);
}
.dark .rd-figure svg {
  --rd-cpu: #7ea6ff;
  --rd-gpu: #f0a35a;
  --rd-rule: color-mix(in oklab, var(--color-fd-foreground) 30%, transparent);
}
.rd-figure figcaption {
  margin-top: 0.625rem;
  font-size: 0.8125rem;
  line-height: 1.25rem;
  color: var(--color-fd-muted-foreground);
  text-align: center;
}
.rd-figure text { fill: var(--rd-fg); font-size: 13px; white-space: pre; }
.rd-figure .rd-t { font-weight: 600; }
.rd-figure .rd-s { fill: var(--rd-muted); font-size: 12px; }
.rd-figure .rd-m { font-family: var(--font-mono, ui-monospace, monospace); font-size: 11px; }
.rd-figure .rd-k {
  fill: var(--rd-muted);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.rd-figure .rd-k.rd-cpu { fill: var(--rd-cpu); }
.rd-figure .rd-k.rd-gpu { fill: var(--rd-gpu); }
.rd-figure .rd-box { fill: var(--rd-bg); stroke: var(--rd-rule); stroke-width: 1; }
.rd-figure .rd-box.rd-cpu {
  fill: color-mix(in oklab, var(--rd-cpu) 9%, var(--rd-bg));
  stroke: color-mix(in oklab, var(--rd-cpu) 55%, transparent);
}
.rd-figure .rd-box.rd-gpu {
  fill: color-mix(in oklab, var(--rd-gpu) 10%, var(--rd-bg));
  stroke: color-mix(in oklab, var(--rd-gpu) 60%, transparent);
}
.rd-figure .rd-box.rd-ghost { fill: transparent; }
.rd-figure .rd-dash { stroke-dasharray: 5 4; }
.rd-figure .rd-line { fill: none; stroke: var(--rd-muted); stroke-width: 1.25; }
.rd-figure .rd-line.rd-cpu { stroke: var(--rd-cpu); }
.rd-figure .rd-line.rd-gpu { stroke: var(--rd-gpu); }
.rd-figure .rd-head { fill: var(--rd-muted); }
.rd-figure .rd-head.rd-cpu { fill: var(--rd-cpu); }
.rd-figure .rd-head.rd-gpu { fill: var(--rd-gpu); }
.rd-figure .rd-dot { fill: var(--rd-muted); }
.rd-figure .rd-dot.rd-cpu { fill: var(--rd-cpu); }
.rd-figure .rd-dot.rd-gpu { fill: var(--rd-gpu); }
.rd-figure .rd-cell { fill: var(--rd-gpu); }
.rd-figure .rd-cell.rd-cpu { fill: var(--rd-cpu); }
.rd-figure .rd-pick { fill: none; stroke: var(--rd-fg); stroke-width: 1.5; }
`;

/** A card around a diagram, with its caption. */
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
      <div className="rd-card">
        <svg viewBox={viewBox} role="img" aria-label={label}>
          <defs>
            {(["plain", "cpu", "gpu"] as const).map((tone) => (
              <marker
                key={tone}
                id={`rd-arrow-${tone}`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M0 1 9 5 0 9z" className={`rd-head rd-${tone}`} />
              </marker>
            ))}
          </defs>
          {children}
        </svg>
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export type Tone = "cpu" | "gpu" | "plain";

/** A rounded box. `dashed` marks what is not built. */
export function Box({
  x,
  y,
  w,
  h,
  tone = "plain",
  dashed = false,
  ghost = false,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  tone?: Tone;
  dashed?: boolean;
  ghost?: boolean;
}) {
  const classes = ["rd-box", tone !== "plain" && `rd-${tone}`];
  if (dashed) {
    classes.push("rd-dash");
  }
  if (ghost) {
    classes.push("rd-ghost");
  }
  return (
    <rect
      className={classes.filter(Boolean).join(" ")}
      x={x}
      y={y}
      width={w}
      height={h}
      rx={9}
    />
  );
}

/** A line with an arrowhead at its end. `d` is an SVG path. */
export function Arrow({
  d,
  tone = "plain",
  dashed = false,
}: {
  d: string;
  tone?: Tone;
  dashed?: boolean;
}) {
  const classes = ["rd-line"];
  if (tone !== "plain") {
    classes.push(`rd-${tone}`);
  }
  if (dashed) {
    classes.push("rd-dash");
  }
  return (
    <path
      className={classes.join(" ")}
      d={d}
      markerEnd={`url(#rd-arrow-${tone})`}
    />
  );
}

/** The pill that marks an opportunity. */
export function NotBuilt({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <rect
        className="rd-box rd-dash"
        x={x}
        y={y}
        width={74}
        height={20}
        rx={10}
      />
      <text className="rd-k" x={x + 37} y={y + 13.5} textAnchor="middle">
        not built
      </text>
    </g>
  );
}

/** The two-line legend: solid is today, dashed is an opportunity. */
export function Legend({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <path className="rd-line" d={`M${x} ${y} h28`} />
      <text className="rd-s" x={x + 36} y={y + 4}>
        exists today
      </text>
      <path className="rd-line rd-dash" d={`M${x + 130} ${y} h28`} />
      <text className="rd-s" x={x + 166} y={y + 4}>
        opportunity, not built
      </text>
    </g>
  );
}
