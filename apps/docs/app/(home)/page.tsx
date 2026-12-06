import Link from "next/link";

import {
  appDescription,
  appName,
  appTagline,
  basePath,
  playgroundUrl,
} from "@/lib/shared";

export default function HomePage() {
  return (
    <main className="flex flex-1 flex-col items-center gap-6 px-6 pt-16 pb-10 text-center md:pt-24">
      <h1 className="text-5xl font-bold tracking-tight md:text-6xl">
        {appName}
      </h1>
      <p className="text-lg text-fd-muted-foreground md:text-xl">
        {appTagline}
      </p>
      <p className="max-w-xl text-fd-muted-foreground">{appDescription}</p>
      <div className="flex gap-3">
        <Link
          href="/docs/intro"
          className="rounded-lg bg-fd-primary px-5 py-2.5 text-sm font-medium text-fd-primary-foreground transition hover:opacity-90"
        >
          Documentation
        </Link>
        <a
          href={playgroundUrl}
          className="rounded-lg border px-5 py-2.5 text-sm font-medium transition hover:bg-fd-accent"
        >
          Playground
        </a>
      </div>
      <img
        src={`${basePath}/images/kinds.png`}
        alt="A circle and two boxes, drawn by closures on the GPU"
        width={256}
        height={256}
        className="mt-6 rounded-lg border"
      />
    </main>
  );
}
