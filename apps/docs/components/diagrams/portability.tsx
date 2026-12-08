import { Arrow, Box, Figure, Legend, Line } from "./figure";

const hosts: { name: string; detail: string; today: boolean }[] = [
  {
    name: "Browsers",
    detail: "navigator.gpu, as in the playground",
    today: true,
  },
  {
    name: "Node",
    detail: "Dawn, the webgpu package, as in the tests",
    today: true,
  },
  { name: "Deno", detail: "its own WebGPU, built on wgpu", today: false },
  {
    name: "React Native",
    detail: "react-native-wgpu, built on Dawn",
    today: false,
  },
  {
    name: "Native apps",
    detail: "Dawn or wgpu, from C++ or Rust",
    today: false,
  },
  { name: "No WebGPU", detail: "a CPU backend, in JS or WASM", today: false },
];

const TOP = 44;
const ROW = 50;
const HEIGHT = 38;
/** Where the line out of the program splits, one branch per host. */
const SPLIT = 290;

/** Where a compiled program can run: what exists today, and what does not. */
export function Portability() {
  const bottom = TOP + hosts.length * ROW - (ROW - HEIGHT);
  const hub = { y: (TOP + bottom) / 2 };
  return (
    <Figure
      viewBox={`15 6 730 ${bottom - 4}`}
      label="A compiled program is a CPU half in JavaScript and a GPU half of WGSL and JSON layouts. It runs today in browsers with WebGPU, and in Node through Dawn, which is how the tests run. Not built or not tried: Deno, React Native through react-native-wgpu, native apps through Dawn or wgpu, and a CPU backend in JavaScript or WASM where there is no WebGPU."
      caption="The runtime asks its host for a GPUDevice. Solid lines are hosts it runs on today; dashed ones are opportunities."
    >
      <Legend x={16} y={18} />

      {/* The compiled program */}
      <Box x={16} y={hub.y - 79} w={210} h={158}>
        <text className="rd-s" x={28} y={hub.y - 59}>
          a compiled program
        </text>
      </Box>
      <Box x={26} y={hub.y - 49} w={190} h={54} tone="cpu">
        <text className="rd-t" x={40} y={hub.y - 26}>
          CPU half
        </text>
        <text className="rd-s" x={40} y={hub.y - 8}>
          an ES module
        </text>
      </Box>
      <Box x={26} y={hub.y + 13} w={190} h={54} tone="gpu">
        <text className="rd-t" x={40} y={hub.y + 36}>
          GPU half
        </text>
        <text className="rd-s" x={40} y={hub.y + 54}>
          WGSL + JSON layouts
        </text>
      </Box>
      <Line
        points={[
          [232, hub.y],
          [SPLIT, hub.y],
        ]}
      />

      {/* The hosts */}
      {hosts.map(({ name, detail, today }, i) => {
        const y = TOP + i * ROW;
        const mid = y + HEIGHT / 2;
        // The first and the last branch carry the line the others leave.
        const outer = i === 0 || i === hosts.length - 1;
        return (
          <g key={name}>
            <Arrow
              points={[
                ...(outer ? ([[SPLIT, hub.y]] as const) : []),
                [SPLIT, mid],
                [326, mid],
              ]}
              dashed={!today}
            />
            <Box x={332} y={y} w={412} h={HEIGHT} dashed={!today}>
              <text className="rd-t" x={348} y={mid + 4.5}>
                {name}
              </text>
              <text className="rd-s" x={730} y={mid + 4.5} textAnchor="end">
                {detail}
              </text>
            </Box>
          </g>
        );
      })}
    </Figure>
  );
}
