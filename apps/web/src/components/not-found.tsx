import { Button } from "@delfos/ui/components/button";
import { Link } from "@tanstack/react-router";

import { m } from "../paraglide/messages.js";
import { EmptyState } from "./layout";

export function NotFound() {
  return (
    <div className="py-16">
      <EmptyState message={m.not_found()}>
        <Button render={<Link to="/markets" />}>{m.back_markets()}</Button>
      </EmptyState>
    </div>
  );
}
