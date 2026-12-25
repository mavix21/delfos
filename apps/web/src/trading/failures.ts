import type { TradeFault } from "@delfos/account/errors";

import { m } from "../paraglide/messages.js";

export const failures = {
  LedgerUnavailable: m.network_error,
  ReleaseRejected: m.release_error,
  AccountRejected: m.owner_error,
  CreationRejected: m.owner_error,
  CreationNotFound: m.account_error,
  SchemaError: m.account_error,
  market: m.market_error,
  quote: m.price_error,
  connection: m.account_error,
  authorization: m.authorization_error,
  refused: m.price_refused,
  superseded: m.changed_error,
  cancelled: m.cancelled_error,
  signing: m.sign_error,
  busy: m.busy_error,
  unpriced: m.unpriced_error,
  paused: m.paused_error,
  late: m.late_error,
  moved: m.price_changed,
  failed: m.failed_error,
  cash: m.no_cash,
  holding: m.no_holding,
  closed: m.closed_round,
} satisfies Record<TradeFault, () => string> & Record<string, () => string>;

export type Failure = keyof typeof failures;

export type Problem = { error: Failure };
