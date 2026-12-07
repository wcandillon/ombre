"use client";

import { Check, Clipboard } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { PlaygroundProgram } from "@/components/playground";
import { type Grid, presenter, retine } from "@/lib/gpu";

/** What the page passes `render` every frame: a program may ignore it. */
interface RenderContext {
  time: number;
  frame: number;
  mouse: { x: number; y: number; down: boolean };
  width: number;
  height: number;
  scale: number;
}

/** The CPU half of each program, which the page calls every frame. */
const LOAD: Record<
  PlaygroundProgram,
  () => Promise<{ render: (context: RenderContext) => unknown }>
> = {
  hello: () => import("@/generated/hello"),
};

/**
 * Runs a program on the canvas while it is on screen, at the size of the
 * pass it returns. Returns whether it runs: until then, without WebGPU or if
 * it fails, the figure keeps its still.
 */
const useProgram = (
  canvas: React.RefObject<HTMLCanvasElement | null>,
  program: PlaygroundProgram,
) => {
  const [running, setRunning] = useState(false);
  useEffect(() => {
    const target = canvas.current;
    if (!target) {
      return undefined;
    }
    let stopped = false;
    let visible = false;
    let frame = 0;
    let frames = 0;
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    });
    observer.observe(target);

    (async () => {
      const [device, { render }] = await Promise.all([
        retine(),
        LOAD[program](),
      ]);
      if (!device || stopped) {
        return;
      }
      const present = presenter(device, target, "opaque");
      const still = matchMedia("(prefers-reduced-motion: reduce)");
      let time = 0;
      let last = performance.now();
      const draw = async () => {
        if (stopped) {
          return;
        }
        const now = performance.now();
        // Time runs only while the picture is on screen.
        if (visible && !still.matches) {
          time += Math.min(now - last, 100) / 1000;
        }
        last = now;
        if (visible || frames === 0) {
          const { width, height } = target.getBoundingClientRect();
          const dpr = Math.min(devicePixelRatio, 2);
          const grid = render({
            time,
            frame: frames++,
            mouse: { x: 0, y: 0, down: false },
            width: Math.round(width * dpr),
            height: Math.round(height * dpr),
            scale: (height * dpr) / 1080,
          }) as Grid;
          if (target.width !== grid.width || target.height !== grid.height) {
            target.width = grid.width;
            target.height = grid.height;
          }
          present(grid);
          await device.queue.onSubmittedWorkDone();
          setRunning(true);
        }
        frame = requestAnimationFrame(draw);
      };
      await draw();
    })().catch((error: unknown) => {
      console.info("The program is not running:", error);
    });

    return () => {
      stopped = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [canvas, program]);
  return running;
};

const Copy = ({ text }: { text: string }) => {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timeout = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timeout);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : "Copy the program"}
      className="ms-auto -me-1.5 rounded-md p-1.5 transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground [&_svg]:size-3.5"
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => setCopied(true))
      }
    >
      {copied ? <Check /> : <Clipboard />}
    </button>
  );
};

/**
 * A pane's code, scrolling inside it: from its end, with `atEnd`. A hidden
 * pane has no height to scroll, so it goes to its end when first shown.
 */
const Code = ({
  children,
  hidden,
  atEnd,
}: {
  children: ReactNode;
  hidden?: boolean;
  atEnd?: boolean;
}) => {
  const pane = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  useLayoutEffect(() => {
    if (hidden || shown.current || !pane.current) {
      return;
    }
    shown.current = true;
    if (atEnd) {
      pane.current.scrollTop = pane.current.scrollHeight;
    }
  }, [atEnd, hidden]);
  return (
    <div
      ref={pane}
      hidden={hidden}
      tabIndex={0}
      className="shiki min-h-0 flex-1 overflow-auto py-3.5 text-[0.8125rem] focus-visible:outline-hidden"
    >
      {children}
    </div>
  );
};

const bar =
  "flex h-9.5 shrink-0 items-center gap-1 overflow-x-auto border-b border-neutral-300 dark:border-neutral-700 px-4 text-sm text-fd-muted-foreground whitespace-nowrap";

export function PlaygroundFrame({
  program,
  file,
  text,
  source,
  tabs,
  still,
  alt,
  atEnd,
}: {
  program: PlaygroundProgram;
  file: string;
  /** The program, to copy. */
  text: string;
  /** The program, highlighted. */
  source: ReactNode;
  /** What it compiles to, highlighted: the CPU half, and each pass. */
  tabs: { label: string; code: ReactNode }[];
  still: string;
  alt: string;
  /** Whether the program shows its end first. */
  atEnd?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const running = useProgram(canvas, program);
  const [tab, setTab] = useState(0);
  return (
    <figure
      dir="ltr"
      className="not-prose my-6 grid overflow-hidden rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-fd-card [grid-template-areas:'result'_'source'_'compiled'] grid-rows-[auto_360px_280px] md:h-[540px] md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)] md:[grid-template-areas:'source_result'_'source_compiled']"
    >
      <div className="flex min-h-0 min-w-0 flex-col border-t border-neutral-300 dark:border-neutral-700 [grid-area:source] md:border-t-0 md:border-e">
        <div className={bar}>
          <span className="font-mono text-fd-foreground">{file}</span>
          <Copy text={text} />
        </div>
        <Code atEnd={atEnd}>{source}</Code>
      </div>
      <div className="flex min-w-0 flex-col border-neutral-300 dark:border-neutral-700 [grid-area:result] md:border-b">
        <div className={bar}>
          <span>Result</span>
          {!running && (
            <span className="ms-auto text-xs">a still: no WebGPU here</span>
          )}
        </div>
        <div className="relative aspect-video bg-[#efeee8]">
          <img
            src={still}
            alt={alt}
            className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-500 ${running ? "opacity-0" : "opacity-100"}`}
          />
          <canvas
            ref={canvas}
            aria-hidden="true"
            className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-500 ${running ? "opacity-100" : "opacity-0"}`}
          />
        </div>
      </div>
      <div className="flex min-h-0 min-w-0 flex-col border-t border-neutral-300 dark:border-neutral-700 [grid-area:compiled] md:border-t-0">
        <div className={bar} role="tablist" aria-label="What it compiles to">
          {tabs.map(({ label }, i) => (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected={tab === i}
              className="rounded-md px-2 py-1 transition-colors hover:text-fd-accent-foreground aria-selected:bg-fd-secondary aria-selected:text-fd-foreground"
              onClick={() => setTab(i)}
            >
              {label}
            </button>
          ))}
        </div>
        {tabs.map(({ label, code }, i) => (
          <Code key={label} hidden={tab !== i} atEnd={atEnd}>
            {code}
          </Code>
        ))}
      </div>
    </figure>
  );
}
