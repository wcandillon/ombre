// Rétine compiles one module: a program cannot import another one yet. The
// examples of the playground share their flowers all the same, through a
// trick: an example imports `./flowers` like any module, which TypeScript
// checks, and before the compiler sees it, the import is replaced by the text
// of the module it names. The playground, its build, the tests and the
// documentation all compile through here. It is not part of the package: the
// real thing would be imports in the compiler.

import fs from "fs";
import path from "path";

const LANGUAGE = "@wcandillon/retine";

/** `import { a, type B } from "<from>";`, over one line or several. */
const IMPORT = /^import\s*\{([^}]*)\}\s*from\s*"([^"]+)";?[ \t]*$/gm;

/** The names an import gives the module: `a`, `type B`, `c as d`. */
const names = (list: string) =>
  list
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

/** The name an item of an import binds: `c as d` binds `d`, `type B` binds `B`. */
const bound = (name: string) =>
  name
    .replace(/^type\s+/, "")
    .split(/\s+as\s+/)
    .pop()!;

/** What a module declares at its top level. */
const DECLARED =
  /^(?:export\s+)?(?:const|let|function|interface|type)\s+(\w+)/gm;
const declared = (text: string) =>
  [...text.matchAll(DECLARED)].map(([, name]) => name);

/** The file an import names, relative to the importing one. */
const resolve = (from: string, file: string) => {
  const base = path.resolve(path.dirname(file), from);
  return [base, `${base}.tsx`, `${base}.ts`].find(
    (each) => fs.existsSync(each) && fs.statSync(each).isFile(),
  );
};

/**
 * The text the compiler is given for `file`: its own, where each import of a
 * module next to it is blank, and the text of those modules after it. Each
 * imported module comes once, without its exports and with its imports of
 * the language merged into one. The lines of `file` keep their numbers, so
 * the compiler's errors point where they should.
 *
 * A module is read from its file, unless `texts` has its text, by its path:
 * the playground compiles the modules as they are being edited.
 *
 * The modules come after the program, so the top level of the program cannot
 * read a constant of one: it is not declared yet. A function can.
 */
export const inline = (
  file: string,
  source = fs.readFileSync(file, "utf8"),
  texts: Record<string, string> = {},
) => {
  const own = new Set<string>();
  const needed = new Map<string, string>();
  const modules: string[] = [];
  const seen = new Set<string>();

  const visit = (at: string, text: string): string =>
    text.replace(IMPORT, (statement, list: string, from: string) => {
      if (from === LANGUAGE) {
        if (at === file) {
          names(list).forEach((name) => own.add(bound(name)));
          return statement;
        }
        names(list).forEach((name) => needed.set(bound(name), name));
        return "";
      }
      const module = from.startsWith(".") ? resolve(from, at) : undefined;
      if (!module) {
        return statement;
      }
      if (!seen.has(module)) {
        seen.add(module);
        const body = visit(
          module,
          texts[module] ?? fs.readFileSync(module, "utf8"),
        );
        modules.push(
          `// --- ${path.basename(module)}, inlined ---\n${body
            .replace(
              /^export\s+(?=(const|let|function|interface|type)\b)/gm,
              "",
            )
            .trim()}`,
        );
      }
      // As many lines as the import took.
      return statement.replace(/[^\n]/g, "");
    });

  const main = visit(file, source);
  if (modules.length === 0) {
    return source;
  }
  // Pasted together, two declarations of one name would clash, or worse, two
  // interfaces would merge without a word.
  const taken = new Set(declared(main));
  for (const name of modules.flatMap(declared)) {
    if (taken.has(name)) {
      throw new Error(
        `${path.basename(file)}: ${name} is declared here and in a module it imports, which is pasted into it`,
      );
    }
    taken.add(name);
  }
  // The names imported from the language are declared too, once, for all of
  // the text: a module that imports `dot` leaves no `dot` to declare.
  for (const name of new Set([...own, ...needed.keys()])) {
    if (taken.has(name)) {
      throw new Error(
        `${path.basename(file)}: ${name} is declared, and imported from ${LANGUAGE} by it or by a module it imports, which is pasted into it`,
      );
    }
  }
  const missing = [...needed]
    .filter(([name]) => !own.has(name))
    .map(([, item]) => item);
  const language =
    missing.length > 0
      ? `import { ${missing.join(", ")} } from "${LANGUAGE}";\n\n`
      : "";
  return `${main.trimEnd()}\n\n${language}${modules.join("\n\n")}\n`;
};

/** Whether `file` is a program, and not a module that programs import. */
export const isProgram = (file: string) =>
  /^export const render\b/m.test(fs.readFileSync(file, "utf8"));
