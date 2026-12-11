# Delfos

Delfos is a peer-to-peer prediction market for everyday people, built on Stellar. You add money in your local currency, trade with one tap and cash out whenever you want. Every result can be checked on Stellar.

> Sportsbooks play against you and Polymarket is built for crypto people. Delfos is a market between people: you join with your local currency, trade with one tap and every result can be verified on Stellar.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) (December 14–29, 2026).

## Who it is for

Football, sports, crypto and news fans outside the United States who live on their phones, starting with Latin America and other emerging markets where mobile betting already moves billions. Their options today are poor:

- Sportsbooks take the other side of every bet and limit the people who win.
- Kalshi serves only the United States and requires KYC.
- Polymarket is built for crypto users, is blocked in several countries and its UMA resolutions have been contested.

## Why prediction markets on Stellar stall

1. **Crypto friction.** Seed phrases, Freighter, XLM for fees, trustlines and a wallet popup on every bet lose consumers at the first step. A "Polymarket on Stellar" for crypto natives competes for a small audience.
2. **Cold-start liquidity.** An order book sits empty without market makers. A parimutuel pool traps users until the end with no early cash-out.
3. **Weak oracles.** Resolution by an admin key or a single unguarded feed. SDF lists "a prediction market... with proper oracle guards" as something Stellar still lacks.
4. **Dead feeds.** Long-horizon markets give users nothing to do today.

## How Delfos closes them

| Gap             | Delfos                                                                                                                                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crypto friction | Local-currency deposits and withdrawals through SEP-24 anchors; USDC underneath, "dollars" on screen. A passkey smart account (Smart Account Kit) with a Protocol 27 delegated session and sponsored fees: one tap to trade or cash out, no popups. |
| Cold start      | Each market runs a Fixed Product Market Maker over complete sets backed 1:1 by USDC: instant prices, early cash-out and provable solvency.                                                                                                          |
| Weak oracles    | On-chain resolution anyone can audit. Price rounds use Reflector with RedStone and Chainlink as fresh sanity checks, staleness and divergence guards and automatic void. Events use bonded optimistic proposals with a challenge window.            |
| Dead feeds      | Live 5-minute BTC rounds that resolve in front of you, plus Boxing Day Premier League matches.                                                                                                                                                      |
| Consumer UX     | A mobile-first interface at the polish bar of [Orchid](https://github.com/mavix21/orchid), in English and Spanish, with plain words instead of crypto jargon.                                                                                       |

## Architecture

```
Phone (passkey) ──► Web app (TanStack Start on Cloudflare Workers)
                        │
                        ├─► Relayer: sponsors fees, testnet faucet
                        ├─► Keeper (Cron Triggers + Durable Objects): opens, fixes and settles rounds, redeems for winners
                        └─► Indexer (Neon Postgres): charts, portfolio, history
                        │
Stellar (Soroban) ◄─────┘
  MarketFactory ─ creates each Market from one shared executable
  Market        ─ USDC SAC collateral, complete sets, FPMM pool, redeem
  Resolver      ─ price mode (Reflector + RedStone/Chainlink guard) and event mode (bond, challenge, arbiter)
  Smart account ─ OpenZeppelin Smart Account Kit with a custom session policy
Anchors ─ SEP-24 deposit and withdrawal, SEP-45 web auth for C-addresses
```

Planned stack: Bun, Turborepo, TanStack Start on Cloudflare Workers, Neon Postgres (`dev` and `main` branches), Effect, Soroban contracts in Rust, Smart Account Kit, SEP-24 and SEP-45, `oxlint` and `oxfmt`, Paraglide (EN/ES).

Closed decisions live in [`docs/decisions/`](docs/decisions/). Testnet facts proven before the hackathon live in [`docs/spikes/`](docs/spikes/).

## Status

### Before December 14 (not scored)

- Monorepo tooling: Bun workspaces, Turborepo, strict TypeScript, Effect, `oxlint` with the anti-slop and no-comments rules, `oxfmt`.
- Agent conventions, glossary and decision records.
- Four throwaway validation spikes, kept outside this repository and summarized in [`docs/spikes/`](docs/spikes/).

No application, UI or contract code exists yet.

### From December 14

- `Market`: complete sets in USDC, FPMM buy and sell with `min_out` and quote expiry, cutoff, redeem, void.
- `Resolver`: price mode for 5-minute BTC rounds and event mode for Premier League matches.
- `MarketFactory` on shared executables.
- Passkey account, session policy, fee relayer and faucet.
- Keeper, indexer and API.
- Web app: home, market page with one-tap trade, live round, portfolio with cash-out.
- SEP-24 deposit and withdrawal.
- Judge inspector with contract IDs and transactions.

## What is simulated or incomplete

Filled in as the build lands. Known in advance:

- Everything runs on Stellar testnet with test USDC.
- In event mode, Marcelo is the declared arbiter for disputed demo markets.
- SDF's test anchor fails deposit payouts on its side for every address type; withdrawals work. The testnet faucet stays available as a fallback.
- Production would require licenses in each country, as Kalshi and Polymarket obtained.

## How to run

Requirements: Bun 1.4.5 or newer.

```sh
bun install
bun run check
```

The single command that starts the demo arrives with the app.

## License

[Apache 2.0](LICENSE)
