// What the pages that run a Rétine program share: the device it runs on, and
// how a pass of colors is drawn on a canvas.

/** What `render` returns: a pass, which knows the buffer it computed into. */
export interface Grid {
  width: number;
  height: number;
  buffer?: GPUBuffer;
}

let configured: Promise<GPUDevice | null> | null = null;

/**
 * The site's one device, which Rétine runs every program on, or null without
 * WebGPU. Its configuration is global: a canvas with a device of its own
 * would have programs compute into buffers of another device.
 */
export const retine = () => {
  configured ??= (async () => {
    if (!("gpu" in navigator)) {
      return null;
    }
    const adapter = await navigator.gpu.requestAdapter();
    const [device, { configure }] = await Promise.all([
      adapter?.requestDevice(),
      import("@wcandillon/retine"),
    ]);
    if (!device) {
      return null;
    }
    configure({ device });
    return device;
  })();
  return configured;
};

// Draws a grid of premultiplied vec4 colors, one fragment per cell, from the
// buffer the pass wrote: nothing is read back.
const PRESENT = /* wgsl */ `
@group(0) @binding(0) var<storage, read> colors: array<vec4f>;
@group(0) @binding(1) var<uniform> size: vec2u;

@vertex
fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let cell = vec2u(at.xy);
  return saturate(colors[cell.y * size.x + cell.x]);
}
`;

/**
 * Draws passes of colors on `canvas`. `premultiplied` lets the page show
 * through what they do not cover; `opaque` ignores their alpha.
 */
export const presenter = (
  device: GPUDevice,
  canvas: HTMLCanvasElement,
  alphaMode: GPUCanvasAlphaMode,
) => {
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode });
  const module = device.createShaderModule({ code: PRESENT });
  const pipeline = device.createRenderPipeline({
    layout: "auto",
    vertex: { module, entryPoint: "vertex" },
    fragment: { module, entryPoint: "fragment", targets: [{ format }] },
  });
  const size = device.createBuffer({
    size: 8,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  return ({ width, height, buffer }: Grid) => {
    if (!buffer) {
      return;
    }
    device.queue.writeBuffer(size, 0, new Uint32Array([width, height]));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: { buffer: size } },
        ],
      }),
    );
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
};
