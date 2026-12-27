import { preloadFonts } from "@delfos/ui/fonts";
import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { NotFound } from "../components/not-found";
import { getLocale } from "../paraglide/runtime.js";
import { readPreferences } from "../preferences";
import stylesheet from "../styles.css?url";

export const Route = createRootRoute({
  loader: readPreferences,
  staleTime: Infinity,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Delfos" },
    ],
    links: [
      { rel: "stylesheet", href: stylesheet },
      { rel: "icon", href: "/polaris.svg" },
    ],
  }),
  shellComponent: Document,
  notFoundComponent: NotFound,
});

function Document({ children }: { children: ReactNode }) {
  const { theme } = Route.useLoaderData();

  preloadFonts();

  return (
    <html lang={getLocale()} data-theme={theme}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
