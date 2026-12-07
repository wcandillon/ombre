"use client";

import { useEffect, useRef, useState } from "react";

import { type Grid, presenter, retine } from "@/lib/gpu";
import { basePath } from "@/lib/shared";

/**
 * The flower of the home page, the lotus of the four of a Rétine program
 * (programs/hero.tsx), running on a canvas: its CPU half, compiled by
 * scripts/programs.ts, is called every
 * frame, and the colors its pass computed are drawn from the GPU buffer,
 * without reading them back. Its colors are premultiplied: what the flower
 * does not cover is transparent, and the page shows through. Without WebGPU,
 * or until the program runs, a picture of it stays in its place.
 */

/**
 * The most pixels across. The flower grows with the width of the page, and a
 * pixel costs little: a few discs. Past this, it is drawn smaller and scaled.
 * The device may allow less: see `largest`.
 */
const MOST = 3200;

/** The side of the largest square whose colors, a vec4f each, fit in one storage buffer. */
const largest = (device: GPUDevice) =>
  Math.floor(Math.sqrt(device.limits.maxStorageBufferBindingSize / 16));

/** The flower the page shows, of the program's four: for now, always the lotus. */
const LOTUS = 2;

export function Flower({ className = "" }: { className?: string }) {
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
    let most = MOST;
    // The canvas is a square: its side, in device pixels.
    const measure = () =>
      Math.min(
        most,
        Math.round(
          target.getBoundingClientRect().width *
            Math.min(window.devicePixelRatio, 2),
        ),
      );

    (async () => {
      const [device, program] = await Promise.all([
        retine(),
        import("@/generated/hero"),
      ]);
      if (!device || stopped) {
        return;
      }
      most = Math.min(MOST, largest(device));
      const present = presenter(device, target, "premultiplied");
      const still = window.matchMedia("(prefers-reduced-motion: reduce)");
      const start = performance.now();
      const draw = async () => {
        if (stopped) {
          return;
        }
        const side = measure();
        if (side > 0) {
          if (target.width !== side) {
            target.width = side;
            target.height = side;
          }
          const time = still.matches ? 0 : (performance.now() - start) / 1000;
          present(
            program.render({
              time,
              frame: frames++,
              mouse: { x: 0, y: 0, down: false },
              width: side,
              height: side,
              scale: side / 1080,
              flower: LOTUS,
            }) as Grid,
          );
          await device.queue.onSubmittedWorkDone();
          setRunning(true);
        }
        frame = requestAnimationFrame(draw);
      };
      await draw();
    })().catch((error: unknown) => {
      // The page keeps the picture.
      console.info("The flower is not running:", error);
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none aspect-square ${className}`}
    >
      <img
        src={`${basePath}/images/hero-${LOTUS}.png`}
        alt=""
        className={`absolute inset-0 h-full w-full transition-opacity duration-700 ${running ? "opacity-0" : "opacity-100"}`}
      />
      <canvas
        ref={canvas}
        className={`absolute inset-0 h-full w-full transition-opacity duration-700 ${running ? "opacity-100" : "opacity-0"}`}
      />
    </div>
  );
}
