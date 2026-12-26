import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { getLocale } from "../paraglide/runtime.js";
import stylesheet from "../styles.css?url";
import { preloadFonts } from "@delfos/ui/fonts";
import type { Theme } from "../components/app-shell";

import { preferences } from "../components/navigation";

type AppSearch = { theme?: Theme } & Partial<ReturnType<typeof preferences>>;

export const Route = createRootRoute({
  validateSearch: (search): AppSearch => {
    return search["theme"] === "dark"
      ? { ...preferences(search), theme: "dark" }
      : preferences(search);
  },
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
});

function Document({ children }: { children: ReactNode }) {
  const { theme = "light" } = Route.useSearch();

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
