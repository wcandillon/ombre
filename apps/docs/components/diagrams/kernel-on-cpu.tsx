import { Arrow, Box, Figure, NotBuilt } from "./figure";

const N = 9;
/** The cell the CPU would step through: p = (128, 96) on a 256 picture. */
const PICK = { col: 4, row: 3 };

/** The coverage of the heart of the flower in each cell of a small grid, from 0 to 1. */
const cells = Array.from({ length: N * N }, (_, i) => {
  const col = i % N;
  const row = Math.floor(i / N);
  const d = Math.hypot(col - 4, row - 4) - 0.9;
  return { col, row, a: Math.min(1, Math.max(0.08, 0.6 - d * 0.5)) };
});

/** The same kernel, on the GPU for every pixel, and on the CPU for one. */
export function KernelOnCpu() {
  const size = 92;
  const step = size / N;
  const gx = 472;
  const gy = 26;
  return (
    <Figure
      viewBox="0 0 760 290"
      label="The body of circle, the heart of the flower of Hello World, as written in TypeScript, compiled two ways. Today it becomes WGSL and runs on the GPU for every pixel at once. Not built: it could also become JavaScript and run on the CPU for one pixel, p = (128, 96), with breakpoints, where each step can be read. Both give 7 for that pixel, just outside the heart, and the two results can be compared."
      caption="An opportunity. The kernel is TypeScript, so the compiler could also write it as JavaScript: one pixel stepped through on the CPU, then compared with what the GPU computed."
    >
      {/* The source */}
      <text className="rd-k" x={16} y={60}>
        as written
      </text>
      <Box x={16} y={72} w={212} h={148} />
      <text className="rd-m" x={30} y={98}>
        {"(p) => {"}
      </text>
      <text className="rd-m rd-s" x={30} y={116}>
        {'  "use gpu";'}
      </text>
      <text className="rd-m" x={30} y={134}>
        {"  return length(p - c) - r;"}
      </text>
      <text className="rd-m" x={30} y={152}>
        {"}"}
      </text>
      <text className="rd-s" x={30} y={182}>
        captured on the CPU
      </text>
      <text className="rd-m" x={30} y={202}>
        c = (128, 128), r = 25
      </text>

      {/* Today: WGSL on the GPU */}
      <Arrow d="M228 120 C250 120 248 72 268 72" tone="gpu" />
      <text className="rd-k rd-gpu" x={270} y={26}>
        today
      </text>
      <Box x={270} y={38} w={170} h={68} tone="gpu" />
      <text className="rd-t" x={284} y={64}>
        WGSL on the GPU
      </text>
      <text className="rd-s" x={284} y={84}>
        every pixel at once
      </text>
      <Arrow d="M440 72 H468" tone="gpu" />
      {cells.map(({ col, row, a }) => (
        <rect
          key={`${col}-${row}`}
          className="rd-cell"
          x={gx + col * step + 0.75}
          y={gy + row * step + 0.75}
          width={step - 1.5}
          height={step - 1.5}
          rx={1.5}
          opacity={a}
        />
      ))}
      <rect
        className="rd-pick"
        x={gx + PICK.col * step}
        y={gy + PICK.row * step}
        width={step}
        height={step}
        rx={2}
      />
      <text
        className="rd-s"
        x={gx + size / 2}
        y={gy + size + 16}
        textAnchor="middle"
      >
        256 × 256 results
      </text>

      {/* Not built: JavaScript on the CPU */}
      <Arrow d="M228 170 C250 170 248 218 268 218" tone="cpu" dashed />
      <NotBuilt x={270} y={152} />
      <Box x={270} y={184} w={170} h={68} tone="cpu" dashed />
      <text className="rd-t" x={284} y={210}>
        JavaScript on the CPU
      </text>
      <text className="rd-s" x={284} y={230}>
        one pixel, breakpoints
      </text>
      <Arrow d="M440 218 H468" tone="cpu" dashed />
      <Box x={470} y={168} w={158} h={100} tone="cpu" dashed />
      {[
        ["p", "(128, 96)"],
        ["p - c", "(0, -32)"],
        ["length", "32"],
        ["return", "7"],
      ].map(([name, value], i) => (
        <g key={name}>
          <text className="rd-m rd-s" x={482} y={192 + i * 20}>
            {name}
          </text>
          <text className="rd-m" x={616} y={192 + i * 20} textAnchor="end">
            {value}
          </text>
        </g>
      ))}

      {/* The comparison */}
      <Arrow
        d={`M${gx + size + 4} ${gy + PICK.row * step + step / 2} C640 ${gy + PICK.row * step + step / 2} 640 126 658 126`}
        tone="gpu"
      />
      <Arrow d="M628 218 C646 218 642 166 658 166" tone="cpu" dashed />
      <Box x={660} y={104} w={84} h={84} dashed />
      <text className="rd-t" x={702} y={128} textAnchor="middle">
        compare
      </text>
      <text className="rd-m" x={702} y={150} textAnchor="middle">
        GPU 7.0
      </text>
      <text className="rd-m" x={702} y={168} textAnchor="middle">
        CPU 7.0
      </text>
    </Figure>
  );
}
