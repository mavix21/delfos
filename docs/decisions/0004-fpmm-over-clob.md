# 0004. A fixed product market maker instead of an order book

Status: Accepted (2026-12-10)

## Context

An order book needs market makers or it sits empty. A parimutuel pool offers no exit before the end. Delfos needs a price on day one and cash-out at any time.

## Decision

Each `Market` runs a Fixed Product Market Maker over its complete sets. A buy splits incoming USDC into complete sets and trades against the pool's outcome reserves; a sell acquires complements and merges them back into USDC. Every trade carries `min_out` and a quote expiry, the reserve product never decreases after rounding, and the pool rejects every trade after the cutoff. Initial liquidity is seeded when the market opens.

## Consequences

- Instant prices and early cash-out without third-party market makers.
- The liquidity provider carries informed-trader losses.
- Math is pure `no_std` Rust on `u128` with `MAX_SUPPLY = 2^60` stroops, so no `U256` is needed ([spike 4](../spikes/04-fpmm-math.md)).
- An order book with a matcher stays deferred ([0002](0002-v1-scope.md)).
