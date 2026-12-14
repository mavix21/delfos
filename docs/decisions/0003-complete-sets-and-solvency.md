# 0003. Complete sets in USDC and the solvency invariant

Status: Accepted (2026-12-10)

## Context

Users must be able to verify that every winning share can be paid, in every outcome, even if everyone redeems in the same ledger.

## Decision

Each `Market` holds its collateral in the native USDC Stellar Asset Contract. Every $1 deposited becomes one complete set: 1 YES and 1 NO. Merging a complete set returns $1. After resolution, a winning share redeems for $1; on void, each share redeems for ½.

Invariant: for every possible resolution, including void, the total payout of all outstanding shares fits inside the USDC the market holds.

Proof: let `Y` and `N` be all unredeemed YES and NO shares, counting pool inventory once, `C` the recorded backing and `B` the USDC the market holds, assuming the asset contract preserves custody between calls.

- Before resolution `Y = N = C <= B`. It starts at zero, split and merge preserve it and moving existing shares keeps both totals.
- After resolution `Y <= C` for Yes, `N <= C` for No or `Y + N <= 2C` for void, always with `C <= B`.
- A redemption burns the owner's whole position `(y, n)`. On Yes or No it lowers the winning total and `C` by the payment. On void it pays `floor((y + n) / 2)`, so `2C` drops by no more than `Y + N` does. No redemption order can exhaust another claim.
- On void, owners holding `(1, 0)` and `(0, 1)` leave one stroop reserved, while one holding `(1, 1)` is paid one. Splitting a redemption would change the rounding, so there is no partial redemption.

## Consequences

- Fees and any other balances are tracked separately from collateral and never count toward backing.
- Redemption burns shares before paying and can never happen twice.
- Contract tests prove the invariant across splits, merges, trades, redemptions and void. The FPMM math spike ([spike 4](../spikes/04-fpmm-math.md)) already shows zero stroops leaked under property tests.
