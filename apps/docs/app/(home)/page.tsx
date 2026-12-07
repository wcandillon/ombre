import Link from "next/link";
import type { ReactNode } from "react";

import { Iris } from "@/components/iris";
import { appName, basePath, githubUrl, playgroundUrl } from "@/lib/shared";

const button =
  "rounded-full border px-5 py-2 text-sm font-medium transition hover:opacity-90";

function Showcase({
  title,
  href,
  image,
  children,
}: {
  title: string;
  href: string;
  image: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col overflow-hidden rounded-2xl border bg-fd-card transition hover:border-fd-primary/40"
    >
      <img
        src={`${basePath}/images/examples/${image}.png`}
        alt=""
        className="aspect-square w-full object-cover transition duration-500 group-hover:scale-[1.02]"
      />
      <div className="flex flex-col gap-2 p-5">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm leading-relaxed text-fd-muted-foreground">
          {children}
        </p>
      </div>
    </Link>
  );
}

export default function HomePage() {
  return (
    <main className="flex flex-1 flex-col">
      <header className="mx-auto grid w-full max-w-6xl items-center gap-10 px-6 pt-12 pb-16 md:grid-cols-[1.1fr_1fr] md:gap-16 md:pt-20">
        <div className="flex flex-col items-center gap-6 text-center md:items-start md:text-left">
          <p className="rounded-full border px-3 py-1 text-xs font-medium text-fd-muted-foreground">
            Proof of concept · WebGPU
          </p>
          <h1 className="text-5xl font-bold tracking-tight sm:text-7xl">
            {appName}
          </h1>
          <p className="max-w-xl text-lg text-fd-muted-foreground md:text-xl">
            One TypeScript program, two computers. Closures and components cross
            from the CPU to the GPU, and from one GPU pass to the next.
          </p>
          <div className="flex flex-row flex-wrap justify-center gap-3">
            <Link
              href="/docs/hello-world"
              className={`${button} border-transparent bg-fd-primary text-fd-primary-foreground`}
            >
              Read the docs
            </Link>
            <a href={playgroundUrl} className={`${button} bg-fd-background`}>
              Playground
            </a>
            <a
              href={githubUrl}
              rel="noreferrer noopener"
              target="_blank"
              className={`${button} bg-fd-background`}
            >
              GitHub
            </a>
          </div>
        </div>
        <div className="mx-auto w-full max-w-md">
          <Iris alt="An iris, drawn by a Rétine program" />
          <p className="mt-4 text-center text-xs text-fd-muted-foreground">
            This eye is a Rétine program, running on your GPU. It follows your
            pointer; press to make it squint.
          </p>
        </div>
      </header>
      <section className="mx-auto grid w-full max-w-6xl gap-6 px-6 pb-20 md:grid-cols-3">
        <Showcase title="Closures" href="/docs/closures" image="hello">
          A closure is made on the CPU and called on the GPU. Changing the scene
          is new data: nothing is recompiled.
        </Showcase>
        <Showcase title="Components" href="/docs/components" image="tiles">
          A pass returns an element; the next pass renders it. A tile hands its
          pixels only the drawings that touch it.
        </Showcase>
        <Showcase
          title="Passes"
          href="/docs/components#state-that-stays-on-the-gpu"
          image="fluid"
        >
          A simulation is a pass per step, each one reading the last. Stable
          Fluids runs twenty-five of them per frame.
        </Showcase>
      </section>
      <footer className="mt-auto border-t py-8 text-center text-sm text-fd-muted-foreground">
        Born from the essay{" "}
        <a
          href="https://wcandillon.dev/article/webgpu-for-two-computers"
          className="underline underline-offset-4"
        >
          WebGPU for Two Computers
        </a>
      </footer>
    </main>
  );
}
