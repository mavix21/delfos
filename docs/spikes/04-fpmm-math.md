# Spike 4: FPMM math in Rust with property tests

Decisions it informs: [0003](../decisions/0003-complete-sets-and-solvency.md), [0004](../decisions/0004-fpmm-over-clob.md).

## Build

Pure `#![no_std]` Rust on `u128` with zero runtime dependencies. Compiles cleanly to a release `wasm32v1-none` target.

## Results

12 of 12 tests passed: 8 `proptest` properties at 5,000 cases each (40,000 cases) plus 4 edge cases. The suite was verified with 3 rounding mutations.

Proven properties:

- The reserve product `k` never decreases.
- A buy followed by a sell never profits, even with `fee = 0`.
- Solvency is exact: 0 stroops leaked.
- No `U256` is needed with `MAX_SUPPLY = 2^60` stroops (about $115B).
