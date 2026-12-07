"use client";

import { useEffect, useRef, useState } from "react";

import { basePath } from "@/lib/shared";

/**
 * Runs the Iris example of the playground on a canvas: its CPU half, compiled
 * by scripts/programs.ts, is called every frame, and the colors its pass
 * computed are drawn from the GPU buffer, without reading them back. The eye
 * follows the pointer anywhere on the page. Without WebGPU, or until the
 * program runs, the picture of it stays in its place.
 */

/** What `render` returns: a pass, which knows the buffer it computed into. */
interface Grid {
  width: number;
  height: number;
  buffer?: GPUBuffer;
}

// Draws a grid of vec4 colors, one fragment per cell, as the playground does.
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
  return vec4f(saturate(colors[cell.y * size.x + cell.x].rgb), 1.0);
}
`;

const presenter = (device: GPUDevice, canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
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
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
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

export function Iris({ size = 512, alt }: { size?: number; alt: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !("gpu" in navigator)) {
      return undefined;
    }
    let stopped = false;
    let frame = 0;
    let frames = 0;
    // The pointer, in units of the scene: the canvas is a square, 1080 high.
    const mouse = { x: 0, y: 0, down: false };
    const move = (event: PointerEvent) => {
      const box = target.getBoundingClientRect();
      mouse.x = ((event.clientX - box.left) * 1080) / box.width;
      mouse.y = ((event.clientY - box.top) * 1080) / box.height;
    };
    const press = (down: boolean) => () => {
      mouse.down = down;
    };
    const down = press(true);
    const up = press(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);

    (async () => {
      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter?.requestDevice();
      if (!device || stopped) {
        return;
      }
      const [retine, program] = await Promise.all([
        import("@wcandillon/retine"),
        import("@/generated/iris"),
      ]);
      retine.configure({ device });
      target.width = size;
      target.height = size;
      const present = presenter(device, target);
      const still = window.matchMedia("(prefers-reduced-motion: reduce)");
      const start = performance.now();
      const draw = async () => {
        if (stopped) {
          return;
        }
        const time = still.matches ? 0 : (performance.now() - start) / 1000;
        present(
          program.render({
            time,
            frame: frames++,
            mouse,
            width: size,
            height: size,
            scale: size / 1080,
          }) as Grid,
        );
        await device.queue.onSubmittedWorkDone();
        setRunning(true);
        frame = requestAnimationFrame(draw);
      };
      await draw();
    })().catch((error: unknown) => {
      // The page keeps the picture.
      console.info("The iris is not running:", error);
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
    };
  }, [size]);

  return (
    // The black around the iris fades into the page.
    <div
      className="relative aspect-square w-full"
      style={{
        maskImage: "radial-gradient(closest-side, #000 84%, transparent 93%)",
      }}
    >
      <img
        src={`${basePath}/images/iris.png`}
        alt={alt}
        className={`absolute inset-0 h-full w-full transition-opacity duration-700 ${running ? "opacity-0" : "opacity-100"}`}
      />
      <canvas
        ref={canvas}
        aria-hidden="true"
        className={`absolute inset-0 h-full w-full transition-opacity duration-700 ${running ? "opacity-100" : "opacity-0"}`}
      />
    </div>
  );
}
