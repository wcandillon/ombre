import { Arrow, Box, Figure } from "./figure";

/** One module, compiled once, split in a CPU half and a GPU half. */
export function ProgramSplit() {
  return (
    <Figure
      viewBox="0 0 760 290"
      label="One module, meadow.tsx, holds CPU code, use gpu functions and compute calls. The compiler, run when the app is built, splits it in two: a CPU half in JavaScript, where a closure is the record of what it captured, and a GPU half, the manifest, with the WGSL and the layouts of each pass. The runtime writes the captures following the layouts and dispatches the passes on a GPUDevice."
      caption="Today. The compiler runs once, when the app is built. What runs afterwards is plain JavaScript, plain WGSL and JSON."
    >
      {/* Column headers */}
      <text className="rd-k" x={16} y={22}>
        your program
      </text>
      <text className="rd-k" x={222} y={22}>
        when it is built
      </text>
      <text className="rd-k" x={386} y={22}>
        two halves
      </text>
      <text className="rd-k" x={622} y={22}>
        when it runs
      </text>

      {/* The module */}
      <Box x={16} y={36} w={170} h={238} />
      <text className="rd-t rd-m" x={30} y={60}>
        meadow.tsx
      </text>
      <text className="rd-s" x={30} y={77}>
        one module
      </text>
      <Box x={28} y={92} w={146} h={50} tone="cpu" />
      <text className="rd-t" x={40} y={113}>
        CPU code
      </text>
      <text className="rd-m" x={40} y={130}>
        flower({"{ c, r }"})
      </text>
      <Box x={28} y={152} w={146} h={50} tone="gpu" />
      <text className="rd-t" x={40} y={173}>
        &quot;use gpu&quot;
      </text>
      <text className="rd-m" x={40} y={190}>
        Tile, Drawings
      </text>
      <Box x={28} y={212} w={146} h={50} />
      <text className="rd-t" x={40} y={233}>
        passes
      </text>
      <text className="rd-m" x={40} y={250}>
        compute(size, k)
      </text>

      {/* The compiler */}
      <Arrow d="M186 155 H220" />
      <Box x={222} y={92} w={128} h={126} />
      <text className="rd-t rd-m" x={236} y={116}>
        compile()
      </text>
      {["type check", "collect", "write WGSL", "write JS"].map((step, i) => (
        <g key={step}>
          <circle className="rd-dot" cx={240} cy={136 + i * 19} r={2.5} />
          <text className="rd-s" x={250} y={140 + i * 19}>
            {step}
          </text>
        </g>
      ))}

      {/* The two halves */}
      <Arrow d="M350 130 C368 130 366 88 384 88" tone="cpu" />
      <Arrow d="M350 180 C368 180 366 205 384 205" tone="gpu" />
      <Box x={386} y={36} w={200} h={104} tone="cpu" />
      <text className="rd-k rd-cpu" x={400} y={58}>
        CPU half
      </text>
      <text className="rd-t" x={400} y={78}>
        JavaScript
      </text>
      <text className="rd-m" x={400} y={100}>
        {"{ $closure: 1, captures }"}
      </text>
      <text className="rd-m" x={400} y={120}>
        __gpu.compute(1, …, size)
      </text>

      <Box x={386} y={152} w={200} h={122} tone="gpu" />
      <text className="rd-k rd-gpu" x={400} y={174}>
        GPU half · manifest
      </text>
      {[0, 1].map((pass) => (
        <g key={pass}>
          <Box x={398} y={186 + pass * 40} w={176} h={30} />
          <text className="rd-m" x={410} y={205 + pass * 40}>
            pass {pass}
          </text>
          <text className="rd-s" x={562} y={205 + pass * 40} textAnchor="end">
            WGSL + layouts
          </text>
        </g>
      ))}

      {/* The runtime and the device */}
      <Arrow d="M586 88 H620" tone="cpu" />
      <Arrow d="M586 205 C606 205 604 150 620 150" tone="gpu" />
      <Box x={622} y={36} w={122} h={140} />
      <text className="rd-t" x={636} y={60}>
        runtime
      </text>
      {["writes captures", "with a DataView", "dispatches", "reads back"].map(
        (line, i) => (
          <text key={line} className="rd-s" x={636} y={84 + i * 19}>
            {line}
          </text>
        ),
      )}
      <Arrow d="M683 176 V212" />
      <Box x={622} y={214} w={122} h={60} />
      <text className="rd-t rd-m" x={636} y={239}>
        GPUDevice
      </text>
      <text className="rd-s" x={636} y={258}>
        any WebGPU
      </text>
    </Figure>
  );
}
