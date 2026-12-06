import { javascript } from "@codemirror/lang-javascript";
import { githubLight } from "@uiw/codemirror-theme-github";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import { examples } from "./lib/examples";
import {
  compileSource,
  loadProgram,
  type Compiled,
  type Mouse,
  type Stats,
} from "./lib/playground";

const extensions = [javascript({ jsx: true, typescript: true })];

export const App = () => {
  const [example, setExample] = useState(examples[0]);
  const [source, setSource] = useState(example.source);
  const [compiled, setCompiled] = useState<Compiled>();
  const [error, setError] = useState<string>();
  const [stats, setStats] = useState<Stats>();
  const [tab, setTab] = useState(0);
  const image = useRef<HTMLCanvasElement>(null);
  const tiles = useRef<HTMLCanvasElement>(null);
  const mouse = useRef<Mouse>({ x: 0, y: 0, down: false });
  // The last pass in big, or every pass of the frame in a grid.
  const [view, setView] = useState<"last" | "all">("last");
  const viewRef = useRef(view);
  viewRef.current = view;
  const passes = useRef<HTMLDivElement>(null);

  // The pointer over the picture, in the pixels of the grid it shows: the
  // canvas is drawn at another size than the grid it holds.
  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const box = canvas.getBoundingClientRect();
    mouse.current.x = ((event.clientX - box.left) * canvas.width) / box.width;
    mouse.current.y = ((event.clientY - box.top) * canvas.height) / box.height;
  };

  // Compile the program a moment after the last keystroke, then run it every
  // frame until the next one replaces it.
  useEffect(() => {
    let running = true;
    const timer = setTimeout(async () => {
      try {
        const next = await compileSource(source);
        if (!running) {
          return;
        }
        const program = await loadProgram(next, image.current!, tiles.current!);
        setCompiled(next);
        setTab((current) => Math.min(current, next.kernels.length));
        setError(undefined);
        const start = performance.now();
        while (running) {
          await program.frame(
            (performance.now() - start) / 1000,
            mouse.current,
            viewRef.current === "all"
              ? { passes: passes.current!, pick: setTab }
              : undefined,
          );
          setStats(program.stats());
          await new Promise(requestAnimationFrame);
        }
      } catch (failure) {
        if (running) {
          setError(String((failure as Error).message ?? failure));
        }
      }
    }, 300);
    return () => {
      running = false;
      clearTimeout(timer);
    };
  }, [source]);

  const tabs = compiled
    ? [
        ...compiled.kernels.map((kernel, i) => ({
          title: `Pass ${i + 1} (${kernel.width}×${kernel.height})`,
          code: kernel.wgsl,
        })),
        {
          title: "CPU",
          code: compiled.js.replace(
            /^const __gpu = .*$/m,
            "const __gpu = __register(/* the passes */);",
          ),
        },
      ]
    : [];

  return (
    <div className="app">
      <header>
        <h1>Rétine playground</h1>
        <select
          value={example.id}
          onChange={(event) => {
            const next = examples.find(({ id }) => id === event.target.value)!;
            setExample(next);
            setSource(next.source);
          }}
        >
          {examples.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <div className="views" role="group" aria-label="View">
          {(
            [
              ["last", "Last pass"],
              ["all", "All passes"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              className={view === id ? "active" : ""}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {stats && (
          <span className="stats">
            {stats.modules} shader modules compiled, {stats.dispatches} passes
            run
          </span>
        )}
      </header>
      <main>
        <section className="editor">
          <CodeMirror
            value={source}
            height="100%"
            theme={githubLight}
            extensions={extensions}
            onChange={setSource}
          />
        </section>
        <section className="output">
          <div className="passes" ref={passes} hidden={view !== "all"} />
          <div className="canvases" hidden={view !== "last"}>
            <figure>
              <canvas
                ref={image}
                width={256}
                height={256}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  point(event);
                  mouse.current.down = true;
                }}
                onPointerMove={point}
                onPointerUp={() => {
                  mouse.current.down = false;
                }}
                onPointerCancel={() => {
                  mouse.current.down = false;
                }}
              />
              <figcaption>What the last pass computed</figcaption>
            </figure>
            <figure>
              <canvas ref={tiles} width={16} height={16} hidden />
              <figcaption>What each tile handed its pixels</figcaption>
            </figure>
          </div>
          {error && <pre className="error">{error}</pre>}
          <nav>
            {tabs.map(({ title }, i) => (
              <button
                key={title}
                className={i === tab ? "active" : ""}
                onClick={() => setTab(i)}
              >
                {title}
              </button>
            ))}
          </nav>
          <pre className="code">{tabs[tab]?.code}</pre>
        </section>
      </main>
    </div>
  );
};
