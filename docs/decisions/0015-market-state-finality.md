# 0015. Market state reports tagged finality

Status: Accepted (2026-12-14)

## Context

The Market interface returned `resolution: Option<Resolution>`. The Soroban SDK 30.0.0 cannot convert an `Option` of a contract enum in test builds ([rs-soroban-sdk#1385](https://github.com/stellar/rs-soroban-sdk/issues/1385)).

## Decision

`state()` returns `finality: Finality`, which is `Open` or `Final(Resolution)`. `Resolution` stays exactly `Yes`, `No`, `Void`.

## Consequences

- One read still gives supply, backing and the result, fully typed.
- Clients and later contracts read a tagged value instead of an optional one.
