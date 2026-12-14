# 0014. Effect test helpers are allowed although marked unstable

Status: Accepted (2026-12-14)

## Context

The testing standard requires `@effect/vitest`. Its 4.2.1 `it` and `it.effect` are marked unstable, and the Effect language service fails the typecheck on any unstable API.

## Decision

`contracts/tsconfig.json` allows the unstable APIs of `@effect/vitest` and nothing else.

## Consequences

- Release tests use `it.effect` as the standard asks.
- Any other unstable API still fails the typecheck.
- A `@effect/vitest` upgrade can change these helpers; the tests are the only consumers.
