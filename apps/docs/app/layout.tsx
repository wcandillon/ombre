import type { Metadata } from "next";
import { Fraunces } from "next/font/google";

import { Provider } from "@/components/provider";
import { appDescription, appName, siteUrl } from "@/lib/shared";
import "./global.css";

// The name of the project, in a serif with soft, rounded ends and a few
// playful letters: Fraunces, at the end of its SOFT and WONK axes.
const display = Fraunces({
  subsets: ["latin"],
  axes: ["SOFT", "WONK", "opsz"],
  variable: "--font-display",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    template: `%s | ${appName}`,
    default: appName,
  },
  description: appDescription,
};

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={display.variable} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
