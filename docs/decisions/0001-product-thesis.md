# 0001. A consumer P2P prediction market, not a crypto-native one

Status: Accepted (2026-12-10)

## Context

Prediction markets on Stellar stall for four reasons:

1. **Crypto friction.** Seed phrases, Freighter, XLM for fees, trustlines and a popup per bet lose consumers before their first trade.
2. **Cold-start liquidity.** Order books sit empty without market makers; parimutuel pools trap users until the end.
3. **Weak oracles.** Admin-key resolution or a single unguarded feed. SDF asks for "a prediction market... with proper oracle guards".
4. **Dead feeds.** Long-horizon markets give users nothing to do today.

Competing as "Polymarket on Stellar" for crypto natives is a losing battle. The larger audience is sports, crypto and news fans outside the United States, mostly on phones, in Latin America and other emerging markets. Their options are sportsbooks that play against them and limit winners, Kalshi (United States only, KYC) and Polymarket (crypto-first, geo-blocked, contested UMA resolutions).

## Decision

Delfos is a consumer-grade peer-to-peer prediction market on Stellar in USDC, global rather than country-specific. It closes the four gaps with Stellar's own strengths:

- local-currency deposits and withdrawals through SEP-24 anchors, with "dollars" on screen ([0008](0008-sep24-ramp.md));
- a passkey smart account with a delegated session and sponsored fees for one-tap trades and cash-out ([0007](0007-delegated-session-account.md));
- an FPMM over USDC complete sets for instant liquidity, early cash-out and provable solvency ([0003](0003-complete-sets-and-solvency.md), [0004](0004-fpmm-over-clob.md));
- auditable on-chain resolution: a guarded multi-oracle price resolver for live 5-minute BTC rounds and bonded optimistic resolution for events ([0005](0005-price-resolution.md), [0006](0006-event-resolution.md));
- a mobile-first interface at Orchid's polish bar, in plain English and Spanish.

Pitch: "Sportsbooks play against you and Polymarket is built for crypto people. Delfos is a market between people: you join with your local currency, trade with one tap and every result can be verified on Stellar."

## Consequences

- The name is Delfos, Spanish for Delphi, the oracle that foretold the future. "Saros" was dropped because Saros Finance already exists; the domain is still open.

- Delfos is presented as a prediction market between people, not a sportsbook. The pitch acknowledges that production needs per-country licenses, as Kalshi and Polymarket obtained. Testnet carries no such constraint.
- It fits SDF's goals: trading generates many transactions and USDC volume.
- The pitch does not lean on features the product does not need: Protocol 25 ZK, ML-DSA, `W...` addresses or millisecond timestamps.
- Competing Stellar prototypes (Soro.Market, Stellar Trade, iPredict) and SCF-funded infrastructure (Soroban Optimistic Oracle, WarpDrive, Prism) are context for the pitch; none is a consumer product with users.
