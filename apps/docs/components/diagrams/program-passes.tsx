import { Arrow, Box, Figure } from "./figure";

/** What the compiler makes of one program, top to bottom. */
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
  { name: "program.js", note: "JavaScript", tone: "cpu", y: 36 },
  { name: "pass 1", note: "WGSL", tone: "gpu", y: 92 },
  { name: "pass 2", note: "WGSL", tone: "gpu", y: 148 },
  { name: "pass n", note: "WGSL", tone: "gpu", y: 240 },
] as const;

const OUT = { x: 436, w: 308, h: 44 };
const COMPILE = { x: 262, y: 128, w: 128, h: 64 };
const MID = COMPILE.y + COMPILE.h / 2;

/** One program, compiled once into JavaScript and any number of passes. */
export function ProgramPasses() {
  return (
    <Figure
      viewBox="0 0 760 300"
      label="One module, program.tsx, holds code that runs on the CPU, functions marked use gpu that run on the GPU, and JSX elements that run in the next pass. The compiler runs once, when the app is built, and turns it into program.js for the CPU and one WGSL module for each pass: pass 1, pass 2, and so on up to pass n, as many as the program needs."
      caption="The compiler runs once, when the app is built: one program becomes JavaScript for the CPU and one WGSL module for each of its passes, however many it has."
    >
      {/* Column headers */}
      <text className="rd-k" x={16} y={22}>
        one program
      </text>
      <text className="rd-k" x={COMPILE.x} y={22}>
        when it is built
      </text>
      <text className="rd-k" x={OUT.x} y={22}>
        any number of passes
      </text>

      {/* The module */}
      <Box x={16} y={36} w={200} h={248} />
      <text className="rd-t rd-m" x={30} y={60}>
        program.tsx
      </text>
      <text className="rd-s" x={30} y={77}>
        one module
      </text>
      {PARTS.map(({ label, note, tone }, i) => {
        const y = 92 + i * 62;
        return (
          <g key={label}>
            <Box x={28} y={y} w={176} h={52} tone={tone} />
            <text className="rd-m" x={40} y={y + 21}>
              {label}
            </text>
            <text className="rd-s" x={40} y={y + 39}>
              {note}
            </text>
          </g>
        );
      })}

      {/* The compiler */}
      <Arrow d={`M216 ${MID} H${COMPILE.x - 2}`} />
      <Box x={COMPILE.x} y={COMPILE.y} w={COMPILE.w} h={COMPILE.h} />
      <text
        className="rd-t rd-m"
        x={COMPILE.x + COMPILE.w / 2}
        y={MID + 4}
        textAnchor="middle"
      >
        compile()
      </text>

      {/* What it compiles to */}
      {OUTPUTS.map(({ name, note, tone, y }, i) => {
        const from = MID + (i - 1.5) * 10;
        const to = y + OUT.h / 2;
        return (
          <g key={name}>
            <Arrow
              d={`M${COMPILE.x + COMPILE.w} ${from} C412 ${from} 412 ${to} ${OUT.x - 2} ${to}`}
              tone={tone}
            />
            <Box x={OUT.x} y={y} w={OUT.w} h={OUT.h} tone={tone} />
            <text
              className={tone === "cpu" ? "rd-t rd-m" : "rd-t"}
              x={OUT.x + 14}
              y={to + 4}
            >
              {name}
            </text>
            <text
              className="rd-s"
              x={OUT.x + OUT.w - 14}
              y={to + 4}
              textAnchor="end"
            >
              {note}
            </text>
          </g>
        );
      })}
      {[-9, 0, 9].map((dy) => (
        <circle
          key={dy}
          className="rd-dot rd-gpu"
          cx={OUT.x + OUT.w / 2}
          cy={(148 + OUT.h + 240) / 2 + dy}
          r={2.5}
        />
      ))}
    </Figure>
  );
}
