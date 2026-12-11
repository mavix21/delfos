# 0010. Positions as internal balances, SEP-41 as an extra

Status: Accepted (2026-12-10)

## Context

Positions could be SEP-41 tokens or balances kept inside each `Market`. Tokens add contracts, trustline-like concerns and transfer paths v1 does not need.

## Decision

Positions are internal balances of each `Market`. `redeem` pays the caller and `redeem_for(owner)` lets the keeper redeem for winners. On void, a predefined vector (½ and ½) applies.

## Consequences

- Fewer contracts and simpler solvency accounting.
- Positions cannot be transferred or traded outside Delfos in v1.
- SEP-41 position tokens remain extra 4 in [0002](0002-v1-scope.md).
