import { useLoaderData, useRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";

const YEAR = 31_536_000;

const cookies = createIsomorphicFn()
  .server(() => getRequestHeader("cookie") ?? "")
  .client(() => document.cookie);

export type Theme = "light" | "dark";

export type Layout = "cards" | "list";

type Preferences = { theme: Theme; layout: Layout };

export function readPreferences(): Preferences {
  const chosen = new Set(cookies().split("; "));

  return {
    theme: chosen.has("theme=dark") ? "dark" : "light",
    layout: chosen.has("layout=list") ? "list" : "cards",
  };
}

export function usePreferences() {
  const router = useRouter();

  function keep(choice: `theme=${Theme}` | `layout=${Layout}`) {
    document.cookie = `${choice}; Path=/; Max-Age=${YEAR}; SameSite=Lax`;
    void router.invalidate();
  }

  return {
    ...useLoaderData({ from: "__root__" }),
    setTheme: (theme: Theme) => keep(`theme=${theme}`),
    setLayout: (layout: Layout) => keep(`layout=${layout}`),
  };
}
