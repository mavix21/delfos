import { createFileRoute } from "@tanstack/react-router";

import { resultFilter, Results, type ResultSearch } from "../markets/results";
import { m } from "../paraglide/messages.js";

export const Route = createFileRoute("/_product/results")({
  validateSearch: (search): ResultSearch => ({
    result: resultFilter(search["result"]),
  }),
  head: () => ({ meta: [{ title: m.results() + " · Delfos" }] }),
  component: ResultsRoute,
});

function ResultsRoute() {
  const { result = "all" } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <Results
      filter={result}
      setFilter={(value) =>
        void navigate({
          search: { result: resultFilter(value) },
          replace: true,
          resetScroll: false,
        })
      }
    />
  );
}
