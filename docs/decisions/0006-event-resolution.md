# 0006. Bonded optimistic event resolution with a named arbiter

Status: Accepted (2026-12-10)

## Context

Football results have no on-chain price feed. Admin-key resolution is the "trust me" pattern Delfos rejects, and Polymarket's UMA disputes show that wording and adjudication must be fixed up front.

## Decision

The `Resolver` event mode works as follows:

1. After the cutoff and the final whistle, anyone proposes the outcome with a USDC bond.
2. A challenge window opens. Without a dispute, the proposal becomes final.
3. A dispute sends the decision to the arbiter named in the market's rules. For the demo, the arbiter is Marcelo, declared in the README.
4. If nobody resolves by a hard deadline, the market voids.

The keeper proposes football results from football-data.org (free plan, Premier League included).

## Consequences

- The receipt shows the proposal, its bond, its challenge window and, if disputed, the arbiter's decision.
- The arbiter is an explicit trust assumption, stated in the README.
- Reclaim zkTLS can later replace the keeper's proposal with a verified claim ([0002](0002-v1-scope.md)). Its verifier checks only a witness signature, so a Delfos adapter would need to rebuild and validate the claim itself.
