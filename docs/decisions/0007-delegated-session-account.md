# 0007. Smart Account Kit with a custom session policy

Status: Superseded by [0019](0019-passkey-per-trade.md) (2026-12-15). Policy details from [spike 2](../spikes/02-delegated-session-policy.md).

## Context

Consumers will not manage seed phrases, hold XLM or confirm a popup per bet. Protocol 27 (CAP-71) delegated authorization lets a smart account grant a limited session.

## Decision

Delfos uses OpenZeppelin's Smart Account Kit with a passkey instead of its own account contract. The first Face ID creates a session grant; every later trade is one tap with no popup, and a relayer sponsors fees.

- The owner passkey lives on its own context rule with no policy.
- The session rule contains only the session key, an `External` ed25519 verifier with the session public key, plus a custom Delfos policy.
- The policy lets the session call only `buy`, `sell` and `redeem`, and only on markets for which `MarketFactory.is_market(addr)` is true. It counts spend only on USDC `transfer`, enforces a daily buy limit and expires. It can never withdraw.
- The app stores each session `rule_id` in Neon Postgres and reuses it.

## Consequences

- A context rule with a policy skips "all signers must sign", so mixing the passkey into the session rule would weaken it; the two rules must stay separate.
- OpenZeppelin's `spending_limit` checks neither recipient nor function, hence the custom policy.
- `Delegated(G)` would require a funded on-chain G-account per session key, so it is not used.
- Without a Mercury indexer, `rules.list()` probes only IDs 0–8, so rule IDs are tracked off-chain.
- Pinned versions: `stellar-accounts` 0.8.0 with `soroban-sdk` ^28.0.0, `smart-account-kit` 0.11.1 with `@stellar/stellar-sdk` ^17.4.0.
