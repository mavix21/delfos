# 0016. An omitted archive restore is not tested

Status: Accepted (2026-12-14)

## Context

The Market proof of behavior asked that a transaction which omits the restore of an archived position fail without creating an empty one. The Stellar host refuses such a transaction before any Market code runs. A local network cannot archive entries.

## Decision

No test covers the omitted restore. The recovery test restores the archived position the way a simulated transaction does, redeems it once and attempts a replay.

## Consequences

- The refusal is a Stellar platform guarantee, not Market behavior.
- A test of it would exercise the Stellar host and add a test-only dependency.
