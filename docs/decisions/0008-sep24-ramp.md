# 0008. SEP-24 as the main ramp, SEP-45 for smart accounts

Status: Accepted (2026-12-11). Flow details from [spike 3](../spikes/03-sep24-sep45-c-address.md).

## Context

Users should move money in and out in their local currency without buying crypto. Delfos accounts are smart accounts (`C...`), so anchor authentication must work for a contract address.

## Decision

- Deposits and withdrawals use SEP-24 anchors, starting with SDF's `testanchor.stellar.org`. The UI shows dollars; USDC stays underneath.
- Anchor authentication uses SEP-45 with the smart account's `C...` address.
- A withdrawal sends a USDC SAC `transfer` to the muxed `M...` address that encodes the anchor's withdraw account and memo ID.
- The testnet faucet (Friendbot, then XLM to USDC on the DEX, then the USDC SAC) stays available as the demo fallback.

## Consequences

- SEP-24 deposits must post `multipart/form-data`; the test anchor returns 500 on `x-www-form-urlencoded`.
- The test anchor's deposit payout fails on its side for both `C...` and classic `G...` addresses, so the demo shows withdrawal live and keeps the faucet for funding.
- SEP-45 needs care with credential types and re-simulation (see spike 3).
- Reflector's testnet FX oracle has EUR, MXN and BRL but not PEN or COP, so local-currency display for those needs another source.
