import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { getMDXComponents } from "@/components/mdx";
import { source } from "@/lib/source";

// Where the documentation starts: there is no /docs page.
const first = "/docs/hello-world";

// Pages that were merged into another one: their links still lead somewhere.
const moved: Record<string, string> = {
  intro: first,
  installation: `${first}#setting-up-a-project`,
  playground: `${first}#try-it-in-the-playground`,
};

/** Where a link to a page that is no longer there should go. */
const movedTo = (slug?: string[]) =>
  slug?.length === 1 ? moved[slug[0]] : undefined;

export default async function Page(props: PageProps<"/docs/[[...slug]]">) {
  const params = await props.params;
  if (!params.slug?.length) {
    redirect(first);
  }
  const target = movedTo(params.slug);
  if (target) {
    redirect(target);
  }
  const page = source.getPage(params.slug);
  if (!page) {
    notFound();
  }

  const MDX = page.data.body;

  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <DocsTitle className="font-display text-4xl font-semibold">
        {page.data.title}
      </DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // Links to other pages by their relative file paths.
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return [
    { slug: [] },
    ...Object.keys(moved).map((slug) => ({ slug: [slug] })),
    ...source.generateParams(),
  ];
}

export async function generateMetadata(
  props: PageProps<"/docs/[[...slug]]">,
): Promise<Metadata> {
  const params = await props.params;
  // A page that redirects has nothing to describe.
  if (!params.slug?.length || movedTo(params.slug)) {
    return {};
  }
  const page = source.getPage(params.slug);
  if (!page) {
    notFound();
  }

  return {
    title: page.data.title,
    description: page.data.description,
  };
}
