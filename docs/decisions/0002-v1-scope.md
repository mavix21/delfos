# 0002. v1 scope, deferrals and extras

Status: Accepted (2026-12-10)

## Context

Only work done from December 14 to 29, 2026 is scored, and judges count only what they can run. Scope is set by what makes the product work end to end, not by time.

## Decision

**In v1:**

- Binary YES/NO markets in USDC.
- Two market types: Premier League football, with Boxing Day (December 26) as the headline content, and live BTC rounds resolved in front of the judges.
- One-tap buy and sell against the pool; cash-out sells to the pool.
- Multi-oracle price resolution and bonded optimistic event resolution.
- SEP-24 deposit and withdrawal against SDF's test anchor.
- Test USDC faucet, portfolio, probability chart, and a contract and transaction inspector for judges.

**Deferred (Marcelo's call):** Orchid-style challenge or gift links and the AI assistant, order book with matcher and market-making bot, parlays, user-created markets, savings or yield, multi-outcome markets.

**Extras, in order, if time allows:**

1. Reclaim zkTLS so football resolves without human input.
2. Cross-chain deposits with Circle CCTP.
3. Multi-outcome markets (home, draw, away).
4. Positions as SEP-41 tokens.
5. Contracts published to Stellar Registry with reproducible builds.
6. Alternative login with MetaMask or Varial (Stellar Wallets Kit).

## Consequences

- Build order: tooling, `Market` core, `Market` pool, `Resolver` price mode, `MarketFactory`, account and session, keeper, indexer and API, web, `Resolver` event mode, SEP-24, judge-facing close-out, extras.
- The 12-contract design in the full architecture reference stays a future reference, not a v1 target.
