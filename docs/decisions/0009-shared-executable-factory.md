# 0009. Shared executables for the market factory

Status: Accepted (2026-12-10)

## Context

Every question is its own `Market` instance. Uploading the same code per market would waste fees and make audits harder.

## Decision

`MarketFactory` creates each `Market` as a new instance of one shared executable (Protocol 28). It stores the question, the rules hash, the cutoff, the resolver and the limits, and answers `is_market(addr)` for the session policy.

## Consequences

- Every market runs identical, auditable code; the judge inspector can show one executable hash for all of them.
- The session policy trusts the factory's registry, so the factory's `is_market` must be exact.
