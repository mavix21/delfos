# Spike 2: delegated session and custom policy

Decision it informs: [0007](../decisions/0007-delegated-session-account.md).

## Verified versions

| Component           | Version | Note                                                             |
| ------------------- | ------- | ---------------------------------------------------------------- |
| `stellar-accounts`  | 0.8.0   | Pins `soroban-sdk` ^28.0.0; `soroban-sdk` 30.0.0 is incompatible |
| `smart-account-kit` | 0.11.1  | Uses `@stellar/stellar-sdk` ^17.4.0                              |
| `stellar-cli`       | 30.0.1  |                                                                  |
| `rustc`             | 1.100.1 |                                                                  |

## Result

A custom policy contract (`session_policy.wasm`, 14,183 bytes, Protocol 28) passed 7 of 7 tests using real `__check_auth`, without `mock_all_auths`, and was verified with mutation tests.

## Gotchas

1. **A context rule with a policy skips "all signers must sign".** The session rule must contain only the session key. The owner passkey stays on a separate rule with no policy.
2. **OpenZeppelin's `spending_limit` checks neither recipient nor function.** The custom policy verifies `MarketFactory.is_market(addr)` and counts spend only on `transfer`.
3. **`Delegated(G)` requires a funded on-chain G-account.** Prefer `External(ed25519 verifier, pubkey)` for session keys.
4. **`smart-account-kit`'s `rules.list()` probes only IDs 0–8 without a Mercury indexer.** Track and reuse `rule_id` in Neon Postgres.
