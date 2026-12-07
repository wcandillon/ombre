import fs from "fs";
import path from "path";

import { compile } from "../compiler";
import { isCandidate, isProgram, unplugin } from "../unplugin";

const scene = path.resolve("src/__tests__/fixtures/scene.tsx");
const hello = path.resolve("src/__tests__/fixtures/hello.gpu.tsx");

/** The plugin as a bundler sees it, and what it asked the bundler to watch. */
const plugin = () => {
  const raw = unplugin.raw({}, { framework: "vite" });
  const plugins = Array.isArray(raw) ? raw : [raw];
  const [retine] = plugins;
  const watched: string[] = [];
  const context = { addWatchFile: (file: string) => watched.push(file) };
  const transform = (code: string, id: string) => {
    if (!retine.transformInclude!(id)) {
      return undefined;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (retine.transform as any).call(context, code, id);
  };
  return { retine, transform, watched };
};

describe("which files are programs", () => {
  test("a script that imports the language and has a directive", () => {
    const code = 'import { vec2 } from "@wcandillon/retine";\nconst f = () => {\n  "use gpu";\n};';
    expect(isProgram("/app/scene.tsx", code)).toBe(true);
  });

  test("a directive alone is not enough: TypeGPU has the same", () => {
    const code = 'import tgpu from "typegpu";\nconst f = () => {\n  "use gpu";\n};';
    expect(isProgram("/app/shader.ts", code)).toBe(false);
  });

  test("importing the language alone is not enough", () => {
    expect(isProgram("/app/types.ts", 'import type { Vec2 } from "@wcandillon/retine";')).toBe(false);
  });

  test("a file named *.gpu.tsx always is", () => {
    expect(isProgram("/app/scene.gpu.tsx", "")).toBe(true);
    expect(isProgram("/app/scene.gpu.ts?import", "")).toBe(true);
    expect(isProgram("/app/scene.gpu.json", "")).toBe(false);
  });

  test("dependencies, styles and virtual modules are never read", () => {
    expect(isCandidate("/app/src/scene.tsx")).toBe(true);
    expect(isCandidate("/app/node_modules/lib/scene.js")).toBe(false);
    expect(isCandidate("/app/src/style.css")).toBe(false);
    expect(isCandidate("\0virtual:compiled")).toBe(false);
    expect(isCandidate("/app/src/scene.tsx", { exclude: /scene/ })).toBe(false);
    expect(isCandidate("/app/src/scene.tsx", { include: /programs/ })).toBe(false);
  });
});

describe("the plugin", () => {
  test("runs before the types are stripped", () => {
    expect(plugin().retine.enforce).toBe("pre");
  });

  test("compiles a program to what the compiler gives", () => {
    const { transform } = plugin();
    const code = fs.readFileSync(scene, "utf8");
    expect(transform(code, scene)).toEqual({ code: compile(scene).js, map: null });
  });

  test("compiles the text it is handed, not the file on disk", () => {
    const { transform } = plugin();
    const code = fs.readFileSync(scene, "utf8").replace("r: 64", "r: 65");
    const { code: js } = transform(code, `${scene}?v=2`);
    expect(js).toContain("__gpu.closure(1, { c, r })");
    expect(js).toContain("r: 65");
  });

  test("compiles a file named *.gpu.tsx", () => {
    const { transform } = plugin();
    const { code } = transform(fs.readFileSync(hello, "utf8"), hello);
    expect(code).toContain("const __gpu = __register(");
    expect(code).not.toContain("use gpu");
  });

  test("watches the modules a program takes its types from", () => {
    const dir = path.resolve(".retine/unplugin");
    fs.mkdirSync(dir, { recursive: true });
    const types = path.join(dir, "types.ts");
    fs.writeFileSync(types, 'import type { Vec2 } from "@wcandillon/retine";\nexport type Shape = (p: Vec2) => number;\n');
    const program = path.join(dir, "program.gpu.ts");
    const code = [
      'import { compute, length, vec2, type Vec2 } from "@wcandillon/retine";',
      'import type { Shape } from "./types";',
      "const circle = ({ c, r }: { c: Vec2; r: number }): Shape => (p) => {",
      '  "use gpu";',
      "  return length(p - c) - r;",
      "};",
      "export const render = () => {",
      "  const shape = circle({ c: vec2(8, 8), r: 4 });",
      "  return compute([16, 16], (p) => {",
      '    "use gpu";',
      "    return shape(p);",
      "  });",
      "};",
    ].join("\n");
    const { transform, watched } = plugin();
    transform(code, program);
    expect(watched).toEqual([types]);
  });

  test("leaves other files as they are", () => {
    const { transform } = plugin();
    expect(transform('export const a = "use gpu";', "/app/a.ts")).toBeUndefined();
    expect(transform("body {}", "/app/a.css")).toBeUndefined();
  });

  test("reports what the compiler refuses, with where", () => {
    const { transform } = plugin();
    const code = 'import { compute } from "@wcandillon/retine";\nexport const f = () => compute([4, 4], 1 as never);';
    expect(() => transform(code, path.resolve("src/__tests__/fixtures/broken.gpu.ts"))).toThrow(
      /broken\.gpu\.ts:2:\d+ compute takes its kernel as a function/,
    );
  });
});
