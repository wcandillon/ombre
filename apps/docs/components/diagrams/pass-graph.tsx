import { Arrow, Box, Figure } from "./figure";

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
      viewBox="15 6 730 284"
      label="The pass graph of the sixty flowers of Components, as in the Meadow example. On the CPU, 120 drawings, each a pair of closures, are uploaded. Pass 0 runs Tile once per tile, 60 by 34, and keeps an element per tile: the tiles grid. Pass 1 runs once per pixel, 960 by 540, renders what its tile kept, and binds the drawings buffer again. Not built: a view that draws this graph and opens any grid in it."
      caption="Sixty flowers, in two passes. The manifest knows each kernel and what it reads; the CPU decides the sizes and how many passes run, and the trace records them. Nothing draws this graph yet."
    >
      {/* Not built: a view of the whole graph */}
      <Box x={176} y={8} w={568} h={34} dashed>
        <text className="rd-s" x={190} y={29.5}>
          not built: a view of this graph, every pass drawn, every grid opened
        </text>
      </Box>

      {/* The scene, on the CPU */}
      <text className="rd-s" x={16} y={88}>
        on the CPU
      </text>
      <Box x={16} y={98} w={128} h={84} tone="cpu">
        <text className="rd-t rd-m" x={30} y={125}>
          drawings
        </text>
        <text className="rd-s" x={30} y={145}>
          120 closure pairs
        </text>
        <text className="rd-s" x={30} y={163}>
          uploaded once
        </text>
      </Box>

      {/* Pass 0 */}
      <Arrow
        points={[
          [150, 140],
          [170, 140],
        ]}
      />
      <text className="rd-s" x={176} y={88}>
        pass 0, 60 × 34
      </text>
      <Box x={176} y={98} w={150} h={84} tone="gpu">
        <text className="rd-t rd-m" x={190} y={125}>
          Tile
        </text>
        <text className="rd-s" x={190} y={145}>
          keeps the drawings
        </text>
        <text className="rd-s" x={190} y={163}>
          that touch its tile
        </text>
      </Box>

      {/* The intermediate grid */}
      <Arrow
        points={[
          [332, 140],
          [352, 140],
        ]}
      />
      <MiniGrid x={358} y={98} size={84} values={kept.map((k) => k / 5)} />
      <text className="rd-m" x={400} y={202} textAnchor="middle">
        tiles
      </text>
      <text className="rd-s" x={400} y={219} textAnchor="middle">
        an element per tile
      </text>

      {/* Pass 1 */}
      <Arrow
        points={[
          [448, 140],
          [468, 140],
        ]}
      />
      <text className="rd-s" x={474} y={88}>
        pass 1, 960 × 540
      </text>
      <Box x={474} y={98} w={150} h={84} tone="gpu">
        <text className="rd-t" x={488} y={125}>
          per pixel
        </text>
        <text className="rd-s" x={488} y={145}>
          renders what
        </text>
        <text className="rd-s" x={488} y={163}>
          its tile kept
        </text>
      </Box>

      {/* The picture */}
      <Arrow
        points={[
          [630, 140],
          [650, 140],
        ]}
      />
      <MiniGrid x={656} y={98} size={84} values={image} />
      <text className="rd-m" x={698} y={202} textAnchor="middle">
        image
      </text>
      <text className="rd-s" x={698} y={219} textAnchor="middle">
        a color per pixel
      </text>

      {/* The drawings buffer, bound again */}
      <Arrow
        points={[
          [80, 188],
          [80, 262],
          [549, 262],
          [549, 188],
        ]}
      />
      <text className="rd-s" x={314} y={282} textAnchor="middle">
        pass 1 binds the drawings buffer again: the tiles hold indices into it
      </text>
    </Figure>
  );
}
