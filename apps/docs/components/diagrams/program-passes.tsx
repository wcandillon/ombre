import { Arrow, Box, Figure } from "./figure";

/** What one program holds, top to bottom. */
const PARTS = [
  { label: "render()", note: "runs on the CPU", tone: "cpu" },
  { label: '"use gpu"', note: "runs on the GPU", tone: "gpu" },
  { label: "<Element />", note: "runs in the next pass", tone: "gpu" },
] as const;

/**
 * What it compiles to: JavaScript, then one WGSL module per pass. The last
 * pass sits after an ellipsis, to say that there can be any number of them.
 */
const OUTPUTS = [
  { name: "program.js", note: "JavaScript", tone: "cpu", y: 4 },
  { name: "pass 1", note: "WGSL", tone: "gpu", y: 66 },
  { name: "pass 2", note: "WGSL", tone: "gpu", y: 112 },
  { name: "pass n", note: "WGSL", tone: "gpu", y: 174 },
] as const;

/** The module: a group, its title in its corner, then its parts. */
const MODULE = { w: 224, title: 34, inset: 12, part: 52, gap: 8 };
const HEIGHT =
  MODULE.title +
  PARTS.length * (MODULE.part + MODULE.gap) -
  MODULE.gap +
  MODULE.inset;
const MID = HEIGHT / 2;
const OUT = { x: 432, w: 228, h: 40 };
/** Where the arrow out of the module splits, one branch per output. */
const SPLIT = 392;
/** The space between a box and the end of an arrow. */
const CLEAR = 6;

/** One program, compiled once into JavaScript and any number of passes. */
export function ProgramPasses() {
  const from = MODULE.w + CLEAR;
  const to = OUT.x - CLEAR;
  const last = OUTPUTS.length - 1;
  return (
    <Figure
      viewBox={`-1 -1 ${OUT.x + OUT.w + 2} ${HEIGHT + 2}`}
      label="One module, program.tsx, holds code that runs on the CPU, functions marked use gpu that run on the GPU, and JSX elements that run in the next pass. The compiler runs once, when the app is built, and turns it into program.js for the CPU and one WGSL module for each pass: pass 1, pass 2, and so on up to pass n, as many as the program needs."
      caption="The compiler runs once, when the app is built: one program becomes JavaScript for the CPU and one WGSL module for each of its passes, however many it has."
    >
      {/* The module */}
      <Box x={0} y={0} w={MODULE.w} h={HEIGHT}>
        <text className="rd-c" x={MODULE.inset + 2} y={MODULE.title / 2 + 5}>
          program.tsx
        </text>
      </Box>
      {PARTS.map(({ label, note, tone }, i) => {
        const y = MODULE.title + i * (MODULE.part + MODULE.gap);
        return (
          <Box
            key={label}
            x={MODULE.inset}
            y={y}
            w={MODULE.w - 2 * MODULE.inset}
            h={MODULE.part}
            tone={tone}
          >
            <text className="rd-t rd-m" x={MODULE.inset + 14} y={y + 22}>
              {label}
            </text>
            <text className="rd-s" x={MODULE.inset + 14} y={y + 39}>
              {note}
            </text>
          </Box>
        );
      })}

      {/* The compiler, along the arrow */}
      <text
        className="rd-c"
        x={(from + SPLIT) / 2}
        y={MID - 11}
        textAnchor="middle"
      >
        compile()
      </text>
      <text
        className="rd-s"
        x={(from + SPLIT) / 2}
        y={MID + 20}
        textAnchor="middle"
      >
        when the app is built
      </text>

      {/* What it compiles to: the first branch carries the arrow from the module */}
      {OUTPUTS.map(({ name, note, tone, y }, i) => {
        const mid = y + OUT.h / 2;
        const branch = [
          [SPLIT, mid],
          [to, mid],
        ] as const;
        return (
          <g key={name}>
            <Arrow
              points={[
                ...(i === 0 ? ([[from, MID]] as const) : []),
                ...(i === 0 || i === last ? ([[SPLIT, MID]] as const) : []),
                ...branch,
              ]}
            />
            <Box x={OUT.x} y={y} w={OUT.w} h={OUT.h} tone={tone}>
              <text
                className={tone === "cpu" ? "rd-t rd-m" : "rd-t"}
                x={OUT.x + 16}
                y={mid + 4.5}
              >
                {name}
              </text>
              <text
                className="rd-s"
                x={OUT.x + OUT.w - 16}
                y={mid + 4.5}
                textAnchor="end"
              >
                {note}
              </text>
            </Box>
          </g>
        );
      })}
      {[-5, 0, 5].map((dy) => (
        <circle
          key={dy}
          className="rd-dot"
          cx={OUT.x + OUT.w / 2}
          cy={(112 + OUT.h + 174) / 2 + dy}
          r={1.5}
        />
      ))}
    </Figure>
  );
}
