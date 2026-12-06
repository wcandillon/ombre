import { javascript } from "@codemirror/lang-javascript";
import { githubLight } from "@uiw/codemirror-theme-github";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useRef, useState } from "react";

import { examples } from "./lib/examples";
import {
  compileSource,
  loadProgram,
  type Compiled,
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
          await program.frame((performance.now() - start) / 1000);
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
          <div className="canvases">
            <figure>
              <canvas ref={image} width={256} height={256} />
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
