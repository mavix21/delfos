import { createContext, use, type ReactNode } from "react";

import { indexes, useIndex } from "./markets/indexed";
import { useChart } from "./markets/probability";
import { useOpenMatch } from "./trading/trade-place";
import { useTrading } from "./trading/trade-panel";
import { useRound } from "./trading/use-round";

function useProductState() {
  const live = useRound();
  const match = useOpenMatch();
  const details = useIndex(indexes.match, match ? "receipt/" + match : null);
  const receipt = details.data?.market === match ? details.data : undefined;
  const trading = useTrading(live, receipt);

  return {
    ...trading,
    live,
    chart: useChart(live.market, trading.through),
    match,
    receipt,
    isUnavailable: Boolean(details.error || (details.data && !receipt)),
  };
}

const Product = createContext<ReturnType<typeof useProductState> | null>(null);

export function ProductProvider({ children }: { children: ReactNode }) {
  return <Product value={useProductState()}>{children}</Product>;
}

export function useProduct() {
  const product = use(Product);

  if (!product) throw new Error("useProduct needs a ProductProvider");

  return product;
}
