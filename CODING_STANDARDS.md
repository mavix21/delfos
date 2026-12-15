# Coding standards

`AGENTS.md` defines mandatory tooling, validation, type-safety and documentation rules. The configured Oxlint rules and Oxfmt settings are authoritative for mechanically enforced style.

## Domain and boundaries

Use `GLOSSARY.md` terminology in code, contracts, events and tests.

Contracts own every rule that moves money: complete sets, pool pricing, cutoff, resolution and redemption. Off-chain services (relayer, keeper, indexer) only submit, observe and display; none can change an outcome or move a user's funds without the owner's passkey authorization. A market's total payout in every possible resolution must fit inside the USDC it holds.

Contract math uses integer stroops, checked arithmetic and rounding that always favors the pool. Bound supply so intermediates fit in `u128`. Keep pure math in `no_std` modules with no runtime dependencies so it can be property-tested off-chain.

In TypeScript, validate external inputs (RPC responses, oracle reads, anchor callbacks, request bodies) with Effect Schema and keep branded domain values. Compose services through Effect services and layers. Represent expected domain outcomes as tagged results; do not collapse distinct outcomes into generic failures.

A submitted transaction is not settled. Show and count a trade only from the ledger: "settling" until confirmed, "settled" with its transaction after. Never show a market as resolved before the `Resolver` finalizes it.

## Change design and verification

Prefer a small public interface that owns complete behavior. Add abstractions for demonstrated needs, and preserve existing package ownership when extending behavior.

## Testing

A test is worth keeping while it catches a behavior change that no other case catches. It costs more than it protects when it repeats a failure another layer already covers, observes how the code works rather than what it does, re-checks a dependency or configuration, or replays a one-off bug that no realistic change would bring back. Keep suites small and avoid large test matrices.

Start with the existing case nearest the public boundary. Describe a change to the behavior that must fail it and a change to the implementation that must still pass it. Derive expected results independently from the requirement. Cover each failure at one layer.

Prioritize fund safety: solvency across every outcome and void, pool invariants under rounding, cutoff enforcement, oracle staleness and divergence guards, exact owner-signed trade amounts and targets, and double redemption. Contract tests exercise real authorization (`__check_auth`), not `mock_all_auths`, wherever a policy or signer is the behavior under test. Use property tests for pricing and solvency math.

| Rule                                                                                                                                                                                                                                  | Enforcing mechanism                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Verify distinct behavior at the lowest public boundary. Extend before adding. Mock only external boundaries. Omit smoke runs, trivial logic, static markup, callback wiring and expectations that restate constants or mirror a mock. | Review-only                                                     |
| Leave compile-time guarantees to TypeScript and Rust. Exercise runtime parsing at external boundaries.                                                                                                                                | Typecheck in CI and review of boundary cases                    |
| For a logic bug, reproduce the failure before fixing it; the reproduction need not stay as a test. For a visual bug, attach before and after screenshots to the PR.                                                                   | Review-only                                                     |
| Assert typed outcomes and the error class, `_tag` or contract error code that the caller handles. Avoid error messages, truthiness, call counts and internal call order.                                                              | Restricted Vitest matchers and review                           |
| Use named parameterized cases for distinct inputs. Run all cases and avoid conditional assertions.                                                                                                                                    | Vitest focused, disabled and conditional test rules, and review |
| Reserve e2e for browser behavior such as passkeys, persistence and navigation across redirects. Locate actions by role or stable test ID. Assert domain data and outcomes independently of UI wording.                                | Review of layer choice                                          |
| Wait for the observable state. Fix flakes at their source. Avoid forced actions, sleeps, idle-network waits and retries that conceal failures.                                                                                        | Review-only                                                     |

Use `@effect/vitest` for TypeScript tests: ordinary `it` for synchronous cases and Effect-returning tests with `yield*` for effectful cases. Use `TestClock` only for code that reads Effect's clock.
