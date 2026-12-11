# 0012. Stack and off-chain services

Status: Accepted (2026-12-11)

## Context

Marcelo built Orchid on this stack and ships fastest with it. Live 5-minute rounds need reliable scheduling.

## Decision

- **Monorepo:** Bun workspaces, Turborepo, strict TypeScript, Effect as the service runtime, `oxlint` and `oxfmt`.
- **Web:** TanStack Start on Cloudflare Workers, Paraglide for English and Spanish.
- **Contracts:** Soroban in Rust: `MarketFactory`, `Market` (FPMM) and `Resolver`.
- **Data:** Neon Postgres with a `dev` branch for development and `main` for production.
- **Relayer:** sponsors fees and runs the test USDC faucet.
- **Keeper:** Cloudflare Cron Triggers and Durable Objects open, fix and close rounds, propose football results and call `redeem_for`.
- **Indexer:** contract events into Neon for charts, portfolio and history.

## Consequences

- Mixtape tracks used for real: Protocol upgrades (Protocol 27 delegated sessions, Protocol 28 shared executables), Better data (Reflector, RedStone, Chainlink) and Smoother building (Smart Account Kit, OpenZeppelin Contracts). Optional: Wider reach (MetaMask, Varial), Stellar got connected (CCTP) and Stellar Registry.

- Off-chain services can submit and observe but cannot change outcomes or move user funds outside a session grant.
- Marcelo deploys and manages Cloudflare resources; agents never do.
