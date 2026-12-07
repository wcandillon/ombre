import { javascript } from "@codemirror/lang-javascript";
import { codeFolding, foldEffect } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { githubLightInit } from "@uiw/codemirror-theme-github";
import CodeMirror from "@uiw/react-codemirror";
import type { Mouse } from "@wcandillon/retine";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import {
  examples,
  importsOf,
  linked,
  linkTo,
  modules,
  type Example,
} from "./lib/examples";
import {
  compileSource,
  loadProgram,
  type Compiled,
  type Picture,
} from "./lib/playground";

/** The scene, in its units: a 1080p picture. Its pixels are another matter. */
const SCENE = { width: 1920, height: 1080 };

const extensions = [javascript({ jsx: true, typescript: true }), codeFolding()];

/**
 * Folds each import that takes more than one line: what a program imports
 * stands between its reader and what it does. The fold gutter opens it.
 */
const foldImports = (view: EditorView) => {
  const { doc } = view.state;
  const effects = [
    ...doc.toString().matchAll(/^import\s*\{[^}]*\}\s*from\s*"[^"]+";?/gm),
  ]
    .map(({ index, 0: statement }) => ({
      from: doc.lineAt(index).to,
      to: index + statement.length,
    }))
    .filter(({ from, to }) => to > from)
    .map((range) => foldEffect.of(range));
  if (effects.length > 0) {
    view.dispatch({ effects });
  }
};
const theme = githubLightInit({
  settings: {
    background: "#fafafa",
    gutterBackground: "#fafafa",
    gutterForeground: "#ccc",
    gutterBorder: "#eee",
    fontFamily: "'SF Mono', 'Fira Code', Monaco, Consolas, monospace",
  },
});

/** What the stats line says about the frames being drawn. */
interface Running {
  width: number;
  height: number;
  passes: number;
  fps: number;
}

/** Whether two frames show the same pictures, under the same labels. */
const same = (a: Picture[], b: Picture[]) =>
  a.length === b.length &&
  a.every((picture, i) => picture.label === b[i].label);

export const App = () => {
  const [example, setExample] = useState<Example>(() => linked(location));
  const [source, setSource] = useState(example.source);
  // The modules, as they are being edited, by the name a program imports
  // them with; and the file the editor shows: the program, or one of them.
  const [texts, setTexts] = useState(modules);
  const [file, setFile] = useState<string>();
  const [compiled, setCompiled] = useState<Compiled>();
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState<Running>();
  const [tab, setTab] = useState(0);
  // The pictures of the last frame, and the canvases they are drawn on. A new
  // program gets new canvases: one that had a 2D context cannot get WebGPU's.
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [generation, setGeneration] = useState(0);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const mouse = useRef<Mouse>({ x: 0, y: 0, down: false });
  // The size of the picture in device pixels: the canvas as it is shown,
  // times the pixel ratio of the screen. It has the aspect of the scene.
  const size = useRef({ width: 384, height: 216 });

  const open = (next: Example) => {
    setExample(next);
    setSource(next.source);
    setTexts(modules);
    setFile(undefined);
  };

  // What the program imports, with what those modules import: the files of
  // the program, after its own.
  const imported = importsOf(source, texts);
  const editing = imported.some(([name]) => name === file) ? file : undefined;
  const files = [
    { name: undefined, title: `${example.id}.tsx` },
    ...imported.map(([name]) => ({ name, title: `${name.slice(2)}.tsx` })),
  ];
  // Only what the program imports is compiled with it.
  const sent = JSON.stringify(Object.fromEntries(imported));

  // Each example is a link, `/examples/<name>`: going back and forth follows
  // it. The address always shows the link to the example that is open.
  useEffect(() => {
    if (location.pathname !== linkTo(example)) {
      history.replaceState(null, "", linkTo(example));
    }
    // Only for the address the page was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const follow = () => open(linked(location));
    addEventListener("popstate", follow);
    return () => removeEventListener("popstate", follow);
  }, []);

  // The pointer over the picture, in units of the scene: whatever the size
  // of the canvas, and of the grid it shows.
  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    mouse.current.x = ((event.clientX - box.left) * SCENE.width) / box.width;
    mouse.current.y = ((event.clientY - box.top) * SCENE.height) / box.height;
  };

  // Compile the program a moment after the last keystroke, then run it every
  // frame until the next one replaces it.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const next = await compileSource(source, JSON.parse(sent));
        if (!live) {
          return;
        }
        const program = await loadProgram(next);
        canvases.current = [];
        setGeneration((current) => current + 1);
        setCompiled(next);
        setTab((current) => Math.min(current, next.kernels.length));
        setError(undefined);
        const start = performance.now();
        let last = start;
        let fps = 0;
        for (let count = 0; live; count++) {
          const shown =
            canvases.current[0]?.getBoundingClientRect().height ?? 0;
          if (shown > 0) {
            const height = Math.max(9, Math.round(shown * devicePixelRatio));
            size.current = {
              width: Math.round((height * SCENE.width) / SCENE.height),
              height,
            };
          }
          const frame = await program.frame(
            {
              time: (performance.now() - start) / 1000,
              frame: count,
              mouse: mouse.current,
              ...size.current,
              scale: size.current.height / SCENE.height,
            },
            canvases.current,
          );
          const now = performance.now();
          fps =
            fps === 0
              ? 1000 / (now - last)
              : fps * 0.9 + (1000 / (now - last)) * 0.1;
          last = now;
          setPictures((current) =>
            same(current, frame.pictures) ? current : frame.pictures,
          );
          setRunning({
            width: frame.pictures[0].width,
            height: frame.pictures[0].height,
            passes: frame.passes,
            fps,
          });
          await new Promise(requestAnimationFrame);
        }
      } catch (failure) {
        if (live) {
          setError(String((failure as Error).message ?? failure));
        }
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [source, sent]);

  const tabs = compiled
    ? [
        ...compiled.kernels.map((kernel, i) => ({
          title:
            kernel.width === undefined
              ? `Pass ${i + 1}`
              : `Pass ${i + 1} · ${kernel.width}×${kernel.height}`,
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
      <aside>
        <div className="brand">
          <strong>Rétine</strong>
          <a href="https://github.com/wcandillon/retine">GitHub</a>
        </div>
        <h2>Examples</h2>
        <nav className="examples">
          {examples.map((each) => (
            <a
              key={each.id}
              href={linkTo(each)}
              className={each.id === example.id ? "active" : ""}
              title={each.title}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey) {
                  return;
                }
                event.preventDefault();
                history.pushState(null, "", linkTo(each));
                open(each);
              }}
            >
              {each.name}
            </a>
          ))}
        </nav>
      </aside>

      <section className="panel program">
        <header>
          <nav className="tabs files">
            {files.map(({ name, title }) => (
              <button
                key={title}
                className={name === editing ? "active" : ""}
                onClick={() => setFile(name)}
              >
                {title}
              </button>
            ))}
          </nav>
        </header>
        <div className="panel-content">
          <CodeMirror
            key={`${example.id}:${editing ?? ""}`}
            value={editing ? texts[editing] : source}
            height="100%"
            theme={theme}
            extensions={extensions}
            onCreateEditor={foldImports}
            onChange={(text) =>
              editing
                ? setTexts((current) => ({ ...current, [editing]: text }))
                : setSource(text)
            }
          />
        </div>
      </section>

      <section className="output">
        <div className="stage">
          <div className="canvases">
            {(pictures.length > 0 ? pictures : [{ label: undefined }]).map(
              ({ label }, i) => (
                <figure key={`${generation}:${i}:${label}`}>
                  <canvas
                    ref={(canvas) => {
                      canvases.current[i] = canvas;
                    }}
                    width={384}
                    height={216}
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
                  <figcaption>{label ?? example.title}</figcaption>
                </figure>
              ),
            )}
          </div>
        </div>

        <div className="bar">
          <div className="stats">
            {running && compiled && (
              <>
                <span>
                  {running.width}×{running.height}
                </span>
                <span>
                  {running.passes} {running.passes === 1 ? "pass" : "passes"}{" "}
                  per frame
                </span>
                <span>
                  {compiled.kernels.length}{" "}
                  {compiled.kernels.length === 1 ? "shader" : "shaders"}
                </span>
                <span>{Math.round(running.fps)} fps</span>
              </>
            )}
          </div>
        </div>
        {error && <pre className="error">{error}</pre>}

        <div className="panel generated">
          <header>
            <nav className="tabs">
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
          </header>
          <pre className="panel-content code">{tabs[tab]?.code}</pre>
        </div>
      </section>
    </div>
  );
};
