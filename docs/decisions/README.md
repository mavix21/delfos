# Decisions

One closed decision per file. Each record states its context, the decision and its consequences in a few lines. Records are closed unless Marcelo reopens one; a change supersedes a record with a new one.

| Record                                              | Decision                                                  |
| --------------------------------------------------- | --------------------------------------------------------- |
| [0001](0001-product-thesis.md)                      | A consumer P2P prediction market, not a crypto-native one |
| [0002](0002-v1-scope.md)                            | v1 scope, deferrals and extras                            |
| [0003](0003-complete-sets-and-solvency.md)          | Complete sets in USDC and the solvency invariant          |
| [0004](0004-fpmm-over-clob.md)                      | A fixed product market maker instead of an order book     |
| [0005](0005-price-resolution.md)                    | Reflector-primary price resolution with guards and void   |
| [0006](0006-event-resolution.md)                    | Bonded optimistic event resolution with a named arbiter   |
| [0007](0007-delegated-session-account.md)           | Smart Account Kit with a custom session policy            |
| [0008](0008-sep24-ramp.md)                          | SEP-24 as the main ramp, SEP-45 for smart accounts        |
| [0009](0009-shared-executable-factory.md)           | Shared executables for the market factory                 |
| [0010](0010-internal-position-balances.md)          | Positions as internal balances, SEP-41 as an extra        |
| [0011](0011-protocol-derived-ux-rules.md)           | UX rules derived from the protocol                        |
| [0012](0012-stack-and-services.md)                  | Stack and off-chain services                              |
| [0013](0013-generated-cargo-lock-size-exception.md) | The Cargo lockfile is exempt from the file-size hook      |
| [0014](0014-effect-vitest-unstable-allowance.md)    | Effect test helpers are allowed although marked unstable  |
| [0015](0015-market-state-finality.md)               | Market state reports tagged finality                      |
| [0016](0016-omitted-restore-is-not-tested.md)       | An omitted archive restore is not tested                  |

## Format

```md
# NNNN. Title

Status: Accepted (YYYY-MM-DD)

## Context

## Decision

## Consequences
```
