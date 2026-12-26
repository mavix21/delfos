import { useNavigate, useSearch, useLocation } from "@tanstack/react-router";
import { Schema } from "effect";

const text = Schema.is(Schema.String);

const tab = Schema.is(
  Schema.Literals(["live", "markets", "portfolio", "styles"]),
);

const contract = Schema.is(
  Schema.String.check(Schema.isPattern(/^C[A-Z2-7]{55}$/)),
);

const result = Schema.is(Schema.Literals(["Yes", "No", "Void"]));
const category = Schema.is(Schema.Literals(["prices", "football", "culture"]));

export function preferences<T>(search: Record<string, T>) {
  return {
    tab: tab(search["tab"]) ? search["tab"] : undefined,
    result: result(search["result"]) ? search["result"] : undefined,
    category: category(search["category"]) ? search["category"] : undefined,
    list: search["list"] === true || undefined,
    q: text(search["q"]) ? search["q"] : undefined,
    match: contract(search["match"]) ? search["match"] : undefined,
    sell: search["sell"] === true || undefined,
  };
}

export function useNavigation() {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { pathname } = useLocation();

  function update(
    values: Partial<ReturnType<typeof preferences>>,
    replace = true,
  ) {
    const hash = location.hash.slice(1);
    void navigate({
      to: pathname === "/preview" ? "/preview" : "/",
      search: (previous) => ({ ...previous, ...values }),
      hash,
      replace: replace || Boolean(hash),
      resetScroll: false,
    });
  }

  function show(value: string, sell = Boolean(search.sell)) {
    if (!tab(value)) return;
    update({ tab: value, sell: sell || undefined }, false);
    window.scrollTo(0, 0);
  }

  return {
    section: search.tab,
    match: search.match,
    browse: () => {
      update({ tab: "markets", match: undefined, sell: undefined }, false);
      window.scrollTo(0, 0);
    },
    openTrade: (match?: string, sell = false) => {
      update(
        { tab: match ? "markets" : "live", match, sell: sell || undefined },
        false,
      );
      window.scrollTo(0, 0);
    },
    show,
    sell: search.sell,
    setSell: (sell: boolean) => update({ sell: sell || undefined }),
    result: search.result ?? "all",
    setResult: (value: string) =>
      update({ result: result(value) ? value : undefined }),
    category: search.category ?? "all",
    setCategory: (value: string) =>
      update({ category: category(value) ? value : undefined }),
    layout: search.list ? "list" : "cards",
    setLayout: (value: string) =>
      update({ list: value === "list" || undefined }),
    query: search.q ?? "",
    setQuery: (q: string) => update({ q }),
    search: search.q !== undefined,
    toggleSearch: () => update({ q: search.q === undefined ? "" : undefined }),
    reset: () =>
      update({ result: undefined, category: undefined, q: undefined }),
  };
}
