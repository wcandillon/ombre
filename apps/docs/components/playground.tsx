import { highlight } from "fumadocs-core/highlight";
import { Pre } from "fumadocs-ui/components/codeblock";

import { PlaygroundFrame } from "@/components/playground-frame";
import hello from "@/generated/hello.json";
import { basePath } from "@/lib/shared";

/**
 * An Ombre program as a figure: the program on the left, what it draws at
 * the top right, and what it compiles to at the bottom right: the CPU half,
 * in JavaScript, and the WGSL of each pass. The program is one of
 * programs/, compiled ahead of time by scripts/programs.ts; the page runs its
 * CPU half on WebGPU, and shows a still of it without.
 */

/** What scripts/programs.ts wrote of each program a playground shows. */
const PROGRAMS = { hello };

export type PlaygroundProgram = keyof typeof PROGRAMS;

const code = (text: string, lang: "tsx" | "js" | "wgsl") =>
  highlight(text.trimEnd(), {
    lang,
    themes: { light: "github-light", dark: "github-dark" },
    defaultColor: false,
    components: { pre: (props) => <Pre {...props} /> },
  });

export async function Playground({
  program,
  alt,
  atEnd,
}: {
  program: PlaygroundProgram;
  /** What the picture shows, for those who do not see it. */
  alt: string;
  /** Whether the program shows its end first: where it comes together. */
  atEnd?: boolean;
}) {
  const { source, cpu, kernels } = PROGRAMS[program];
  const tabs = [
    { label: "CPU · JavaScript", code: await code(cpu, "js") },
    ...(await Promise.all(
      kernels.map(async (wgsl, i) => ({
        label: kernels.length === 1 ? "GPU · WGSL" : `Pass ${i + 1} · WGSL`,
        code: await code(wgsl, "wgsl"),
      })),
    )),
  ];
  return (
    <PlaygroundFrame
      program={program}
      file={`${program}.tsx`}
      text={source}
      source={await code(source, "tsx")}
      tabs={tabs}
      still={`${basePath}/images/programs/${program}.png`}
      alt={alt}
      atEnd={atEnd}
    />
  );
}
