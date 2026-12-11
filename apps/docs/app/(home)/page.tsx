import Link from "next/link";

import { Flower } from "@/components/flower";
import { appDescription, appName, githubUrl } from "@/lib/shared";

const button =
  "rounded-full px-5 py-2 text-sm font-medium transition hover:opacity-90";

export default function HomePage() {
  return (
    <main className="relative flex min-h-[calc(100svh-3.5rem)] flex-1 flex-col overflow-hidden">
      {/*
        A flower, an Ombre program, cut in half by the edge of the page: the
        right edge on a wide screen, the bottom one on a narrow one. On a wide
        screen its size follows the width of the page, so the wider the page,
        the more the top and bottom of the flower are cut too.
      */}
      <Flower className="absolute bottom-0 left-1/2 w-[130vw] max-w-[44rem] -translate-x-1/2 translate-y-1/2 md:top-1/2 md:right-0 md:bottom-auto md:left-auto md:w-[66vw] md:max-w-none md:translate-x-1/2 md:-translate-y-1/2" />
      <section className="relative mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-6 px-6 pt-16 pb-[min(70vw,24rem)] text-center md:items-start md:py-24 md:text-left">
        <h1 className="font-display text-7xl font-semibold tracking-tight sm:text-8xl md:text-9xl">
          {appName}
        </h1>
        <p className="max-w-md text-lg text-fd-muted-foreground md:text-xl">
          {appDescription}
        </p>
        <div className="flex flex-row flex-wrap justify-center gap-3">
          <Link
            href="/docs/hello-world"
            className={`${button} bg-fd-primary text-fd-primary-foreground`}
          >
            Learn more
          </Link>
          <a
            href={githubUrl}
            rel="noreferrer noopener"
            target="_blank"
            className={`${button} border bg-fd-background`}
          >
            GitHub
          </a>
        </div>
      </section>
    </main>
  );
}
