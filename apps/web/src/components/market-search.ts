import { useNavigate, useSearch } from "@tanstack/react-router";
import { Schema } from "effect";

const text = Schema.is(Schema.String);
const Category = Schema.Literals(["prices", "football", "culture"]);
const category = Schema.is(Category);

type MarketSearch = {
  category?: typeof Category.Type | undefined;
  q?: string | undefined;
};

export function marketSearch<T>(search: Record<string, T>): MarketSearch {
  return {
    category: category(search["category"]) ? search["category"] : undefined,
    q: text(search["q"]) ? search["q"] : undefined,
  };
}

export function useMarketSearch() {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();

  const update = (values: MarketSearch) =>
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, ...values }),
      replace: true,
      resetScroll: false,
    });

  return {
    category: search.category ?? "all",
    setCategory: (value: string) =>
      update({ category: category(value) ? value : undefined }),
    query: search.q ?? "",
    setQuery: (q: string) => update({ q }),
    isSearching: search.q !== undefined,
    toggleSearch: () => update({ q: search.q === undefined ? "" : undefined }),
    reset: () => update({ category: undefined, q: undefined }),
  };
}
