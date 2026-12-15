# 0019. Confirm each trade with the owner’s passkey

Status: Accepted (2026-12-15). Supersedes [0007](0007-delegated-session-account.md).

## Context

People want to confirm a purchase or cash-out with their device, just as they would a payment. Checking Cash should feel as easy as reopening the app.

## Decision

- Every buy and cash-out requires a fresh signature from the owner’s passkey over that exact trade. No delegated trading authority or user spending or selling limits.
- Show amounts in dollars. A browser that remembers the account shows Cash and positions without a prompt, even after a reload.
- On a browser that remembers no account, “Sign in with my passkey” uses one discoverable assertion to find the account. Sign-in cannot authorize a trade.
- Delfos sponsors network fees. The sponsor controls its own fee budget and faucet inventory independently of trade amounts.

## Consequences

This retires the one-tap trading and session-policy assumptions in [0001](0001-product-thesis.md), [0002](0002-v1-scope.md), [0009](0009-shared-executable-factory.md), [0012](0012-stack-and-services.md) and [0018](0018-one-factory-per-market-mode.md). Market rules and factory trust remain unchanged.
