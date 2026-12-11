# 0003. Complete sets in USDC and the solvency invariant

Status: Accepted (2026-12-10)

## Context

Users must be able to verify that every winning share can be paid, in every outcome, even if everyone redeems in the same ledger.

## Decision

Each `Market` holds its collateral in the native USDC Stellar Asset Contract. Every $1 deposited becomes one complete set: 1 YES and 1 NO. Merging a complete set returns $1. After resolution, a winning share redeems for $1; on void, each share redeems for ½.

Invariant: for every possible resolution, including void, the total payout of all outstanding shares fits inside the USDC the market holds.

## Consequences

- Fees and any other balances are tracked separately from collateral and never count toward backing.
- Redemption burns shares before paying and can never happen twice.
- Contract tests prove the invariant across splits, merges, trades, redemptions and void. The FPMM math spike ([spike 4](../spikes/04-fpmm-math.md)) already shows zero stroops leaked under property tests.
