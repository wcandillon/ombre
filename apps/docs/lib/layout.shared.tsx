import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

import { appName, playgroundUrl } from "./shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="font-display text-lg font-semibold">{appName}</span>
      ),
      url: "/",
    },
    links: [
      {
        text: "Docs",
        url: "/docs/hello-world",
        active: "nested-url",
      },
      {
        text: "Playground",
        url: playgroundUrl,
        // The playground is a separate app (apps/example), not a Next route.
        external: true,
      },
    ],
  };
}
