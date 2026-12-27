import type { ContractId } from "@delfos/account/release";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

export function MarketLink({
  market,
  isMatch,
  ...props
}: {
  className?: string;
  children?: ReactNode;
  market: typeof ContractId.Type;
  isMatch: boolean;
}) {
  return isMatch ? (
    <Link
      {...props}
      to="/markets/$match"
      params={{ match: market }}
      state={{ action: "buy" }}
    />
  ) : (
    <Link {...props} to="/rounds/$round" params={{ round: market }} />
  );
}
