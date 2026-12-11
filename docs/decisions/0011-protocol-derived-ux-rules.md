# 0011. UX rules derived from the protocol

Status: Accepted (2026-12-10)

## Context

A consumer interface must never promise more than the ledger guarantees.

## Decision

- **Cash-out** shows the real exit price for that size, not the mid price.
- **Trade status** shows "Matched, settling…" and then "Settled" with a link to the transaction. Anything unsettled never counts as available.
- **At zero** a round shows "Trading closed, checking prices", never "resolved" before the `Resolver` finalizes it.
- **Balance** is one visible number, "Cash".
- **Copy** uses plain words, in English and Spanish, with no crypto jargon outside receipts and the judge inspector.

## Consequences

- The web app reads settlement from the ledger or indexer, never from submission acknowledgements.
- Receipts show oracle values or the proposal, bond and challenge window behind each result.
