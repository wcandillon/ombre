import { Arrow, Box, Figure } from "./figure";

/** What the module holds, top to bottom. */
const PARTS = [
  { title: "CPU code", code: "flower({ c, r })", tone: "cpu" },
  { title: '"use gpu"', code: "Tile, Drawings", tone: "gpu" },
  { title: "passes", code: "compute(size, k)", tone: "plain" },
] as const;

/** The steps of the compiler, in their order. */
const STEPS = ["type check", "collect", "write WGSL", "write JS"];

/** One module, compiled once, split in a CPU half and a GPU half. */
export function ProgramSplit() {
  return (
    <Figure
      viewBox="15 12 730 264"
      label="One module, meadow.tsx, holds CPU code, use gpu functions and compute calls. The compiler, run when the app is built, splits it in two: a CPU half in JavaScript, where a closure is the record of what it captured, and a GPU half, the manifest, with the WGSL and the layouts of each pass. The runtime writes the captures following the layouts and dispatches the passes on a GPUDevice."
      caption="Today. The compiler runs once, when the app is built. What runs afterwards is plain JavaScript, plain WGSL and JSON."
    >
      {/* The module */}
      <Box x={16} y={36} w={170} h={238}>
        <text className="rd-c" x={28} y={56}>
          meadow.tsx
        </text>
      </Box>
      {PARTS.map(({ title, code, tone }, i) => {
        const y = 66 + i * 68;
        return (
          <Box key={title} x={26} y={y} w={150} h={60} tone={tone}>
            <text className="rd-t" x={38} y={y + 25}>
              {title}
            </text>
            <text className="rd-m" x={38} y={y + 44}>
              {code}
            </text>
          </Box>
        );
      })}

      {/* The compiler */}
      <Arrow
        points={[
          [192, 155],
          [220, 155],
        ]}
      />
      <text className="rd-s" x={226} y={84}>
        when the app is built
      </text>
      <Box x={226} y={92} w={120} h={126}>
        <text className="rd-t rd-m" x={240} y={117}>
          compile()
        </text>
        {STEPS.map((step, i) => (
          <text key={step} className="rd-s" x={240} y={142 + i * 19}>
            {i + 1}
            <tspan x={256}>{step}</tspan>
          </text>
        ))}
      </Box>

      {/* The two halves */}
      <Arrow
        points={[
          [352, 155],
          [364, 155],
          [364, 88],
          [380, 88],
        ]}
      />
      <Arrow
        points={[
          [364, 155],
          [364, 213],
          [380, 213],
        ]}
      />
      <Box x={386} y={36} w={200} h={104} tone="cpu">
        <text className="rd-t" x={400} y={61}>
          CPU half
        </text>
        <text className="rd-s" x={572} y={61} textAnchor="end">
          JavaScript
        </text>
        <text className="rd-m" x={400} y={93}>
          {"{ $closure: 1, captures }"}
        </text>
        <text className="rd-m" x={400} y={114}>
          __gpu.compute(1, …, size)
        </text>
      </Box>
      <Box x={386} y={152} w={200} h={122} tone="gpu">
        <text className="rd-t" x={400} y={177}>
          GPU half
        </text>
        <text className="rd-s" x={572} y={177} textAnchor="end">
          the manifest
        </text>
        {[0, 1].map((pass) => {
          const y = 190 + pass * 38;
          return (
            <g key={pass}>
              <rect
                className="rd-row"
                x={396}
                y={y}
                width={180}
                height={32}
                rx={6}
              />
              <text className="rd-m" x={408} y={y + 20}>
                pass {pass}
              </text>
              <text className="rd-s" x={564} y={y + 20} textAnchor="end">
                WGSL + layouts
              </text>
            </g>
          );
        })}
      </Box>

      {/* The runtime and the device */}
      <Arrow
        points={[
          [592, 88],
          [620, 88],
        ]}
      />
      <Arrow
        points={[
          [592, 213],
          [604, 213],
          [604, 150],
          [620, 150],
        ]}
      />
      <text className="rd-s" x={626} y={28}>
        when it runs
      </text>
      <Box x={626} y={36} w={118} h={140}>
        <text className="rd-t" x={640} y={61}>
          runtime
        </text>
        {["writes captures", "with a DataView", "dispatches", "reads back"].map(
          (line, i) => (
            <text key={line} className="rd-s" x={640} y={86 + i * 19}>
              {line}
            </text>
          ),
        )}
      </Box>
      <Arrow
        points={[
          [685, 182],
          [685, 208],
        ]}
      />
      <Box x={626} y={214} w={118} h={60}>
        <text className="rd-t rd-m" x={640} y={240}>
          GPUDevice
        </text>
        <text className="rd-s" x={640} y={259}>
          any WebGPU
        </text>
      </Box>
    </Figure>
  );
}
