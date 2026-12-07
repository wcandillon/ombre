import { Arrow, Box, Figure, Legend } from "./figure";

const hosts: { name: string; detail: string; today: boolean }[] = [
  { name: "Browsers", detail: "navigator.gpu · the playground", today: true },
  { name: "Node", detail: "Dawn, the webgpu package · the tests", today: true },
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

/** Where a compiled program can run: what exists today, and what does not. */
export function Portability() {
  const hub = { x: 262, y: TOP + (hosts.length * ROW - (ROW - HEIGHT)) / 2 };
  return (
    <Figure
      viewBox={`0 0 760 ${TOP + hosts.length * ROW + 4}`}
      label="A compiled program is a CPU half in JavaScript and a GPU half of WGSL and JSON layouts. It runs today in browsers with WebGPU, and in Node through Dawn, which is how the tests run. Not built or not tried: Deno, React Native through react-native-wgpu, native apps through Dawn or wgpu, and a CPU backend in JavaScript or WASM where there is no WebGPU."
      caption="The runtime asks its host for a GPUDevice. Solid lines are hosts it runs on today; dashed ones are opportunities."
    >
      <Legend x={16} y={18} />

      {/* The compiled program */}
      <text className="rd-k" x={16} y={hub.y - 78}>
        a compiled program
      </text>
      <Box x={16} y={hub.y - 66} w={210} h={56} tone="cpu" />
      <text className="rd-t" x={30} y={hub.y - 42}>
        CPU half
      </text>
      <text className="rd-s" x={30} y={hub.y - 23}>
        an ES module
      </text>
      <Box x={16} y={hub.y + 2} w={210} h={56} tone="gpu" />
      <text className="rd-t" x={30} y={hub.y + 26}>
        GPU half
      </text>
      <text className="rd-s" x={30} y={hub.y + 45}>
        WGSL + JSON layouts
      </text>
      <path
        className="rd-line"
        d={`M226 ${hub.y - 38} C246 ${hub.y - 38} 244 ${hub.y} ${hub.x} ${hub.y}`}
      />
      <path
        className="rd-line"
        d={`M226 ${hub.y + 30} C246 ${hub.y + 30} 244 ${hub.y} ${hub.x} ${hub.y}`}
      />
      <circle className="rd-dot" cx={hub.x} cy={hub.y} r={3.5} />

      {/* The hosts */}
      {hosts.map(({ name, detail, today }, i) => {
        const y = TOP + i * ROW;
        const mid = y + HEIGHT / 2;
        return (
          <g key={name}>
            <Arrow
              d={`M${hub.x + 4} ${hub.y} C${hub.x + 40} ${hub.y} ${hub.x + 30} ${mid} 330 ${mid}`}
              dashed={!today}
            />
            <Box
              x={332}
              y={y}
              w={412}
              h={HEIGHT}
              dashed={!today}
              ghost={!today}
            />
            <text className="rd-t" x={348} y={mid + 4.5}>
              {name}
            </text>
            <text className="rd-s" x={730} y={mid + 4.5} textAnchor="end">
              {detail}
            </text>
          </g>
        );
      })}
    </Figure>
  );
}
