import { Arrow, Box, Figure, NotBuilt } from "./figure";

/** How many drawings each of 6 × 6 tiles kept, for the picture of a grid. */
const kept = [
  0, 1, 2, 2, 1, 0, 1, 3, 4, 4, 3, 1, 2, 4, 5, 5, 4, 2, 2, 4, 5, 5, 4, 2, 1, 3,
  4, 4, 3, 1, 0, 1, 2, 2, 1, 0,
];

/** A small grid, its cells tinted by `values` (0 to 1). */
function MiniGrid({
  x,
  y,
  size,
  values,
}: {
  x: number;
  y: number;
  size: number;
  values: number[];
}) {
  const n = Math.round(Math.sqrt(values.length));
  const step = size / n;
  return (
    <g>
      {values.map((v, i) => (
        <rect
          key={i}
          className="rd-cell"
          x={x + (i % n) * step + 0.75}
          y={y + Math.floor(i / n) * step + 0.75}
          width={step - 1.5}
          height={step - 1.5}
          rx={1.5}
          opacity={0.1 + v * 0.85}
        />
      ))}
    </g>
  );
}

const image = Array.from({ length: 100 }, (_, i) => {
  const d = Math.hypot((i % 10) - 4.5, Math.floor(i / 10) - 4.5);
  return Math.max(0, 1 - Math.abs(d - 2.8) / 2.2);
});

/** The passes of the sixty flowers of Components, as the manifest and the trace know them. */
export function PassGraph() {
  return (
    <Figure
      viewBox="0 0 760 300"
      label="The pass graph of the sixty flowers of Components, as in the Meadow example. On the CPU, 120 drawings, each a pair of closures, are uploaded. Pass 0 runs Tile once per tile, 60 by 34, and keeps an element per tile: the tiles grid. Pass 1 runs once per pixel, 960 by 540, renders what its tile kept, and binds the drawings buffer again. Not built: a view that draws this graph and opens any grid in it."
      caption="Sixty flowers, in two passes. The manifest knows each kernel and what it reads; the CPU decides the sizes and how many passes run, and the trace records them. Nothing draws this graph yet."
    >
      {/* Not built: a view of the whole graph */}
      <Box x={176} y={8} w={568} h={34} dashed ghost />
      <NotBuilt x={188} y={15} />
      <text className="rd-s" x={274} y={29.5}>
        a pass graph view: every pass drawn, every grid opened
      </text>

      {/* The scene, on the CPU */}
      <text className="rd-k rd-cpu" x={16} y={86}>
        CPU
      </text>
      <Box x={16} y={98} w={128} h={84} tone="cpu" />
      <text className="rd-t rd-m" x={30} y={124}>
        drawings
      </text>
      <text className="rd-s" x={30} y={144}>
        120 closure pairs
      </text>
      <text className="rd-s" x={30} y={162}>
        uploaded once
      </text>

      {/* Pass 0 */}
      <Arrow d="M144 140 H174" />
      <text className="rd-k rd-gpu" x={176} y={86}>
        pass 0 · 60 × 34
      </text>
      <Box x={176} y={98} w={150} h={84} tone="gpu" />
      <text className="rd-t rd-m" x={190} y={124}>
        Tile
      </text>
      <text className="rd-s" x={190} y={144}>
        keeps the drawings
      </text>
      <text className="rd-s" x={190} y={162}>
        that touch its tile
      </text>

      {/* The intermediate grid */}
      <Arrow d="M326 140 H354" tone="gpu" />
      <MiniGrid x={358} y={98} size={84} values={kept.map((k) => k / 5)} />
      <text className="rd-m" x={400} y={202} textAnchor="middle">
        tiles
      </text>
      <text className="rd-s" x={400} y={219} textAnchor="middle">
        an element per tile
      </text>

      {/* Pass 1 */}
      <Arrow d="M444 140 H472" tone="gpu" />
      <text className="rd-k rd-gpu" x={474} y={86}>
        pass 1 · 960 × 540
      </text>
      <Box x={474} y={98} w={150} h={84} tone="gpu" />
      <text className="rd-t" x={488} y={124}>
        per pixel
      </text>
      <text className="rd-s" x={488} y={144}>
        renders what
      </text>
      <text className="rd-s" x={488} y={162}>
        its tile kept
      </text>

      {/* The picture */}
      <Arrow d="M624 140 H652" tone="gpu" />
      <MiniGrid x={656} y={98} size={84} values={image} />
      <text className="rd-m" x={698} y={202} textAnchor="middle">
        image
      </text>
      <text className="rd-s" x={698} y={219} textAnchor="middle">
        a color per pixel
      </text>

      {/* The drawings buffer, bound again */}
      <Arrow d="M80 182 V250 Q80 262 92 262 H537 Q549 262 549 250 V186" />
      <text className="rd-s" x={314} y={282} textAnchor="middle">
        pass 1 binds the drawings buffer again: the tiles hold indices into it
      </text>
    </Figure>
  );
}
