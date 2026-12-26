import { createFileRoute } from "@tanstack/react-router";
import { Preview, type Theme } from "../preview/preview";

export const Route = createFileRoute("/preview")({
  head: () => ({
    links: [{ rel: "expect", href: "#preview-end", blocking: "render" }],
  }),
  component: PreviewRoute,
});

function PreviewRoute() {
  const { theme = "light" } = Route.useSearch();
  const navigate = Route.useNavigate();

  const changeTheme = (theme: Theme) =>
    void navigate({
      search: (previous) => ({ ...previous, theme }),
      replace: true,
      resetScroll: false,
    });

  return <Preview theme={theme} changeTheme={changeTheme} />;
}
