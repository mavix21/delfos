# Spike 3: SEP-24 and SEP-45 with a C-address

Decision it informs: [0008](../decisions/0008-sep24-ramp.md).

## Setup

- Anchor: `testanchor.stellar.org`.
- Smart account: `CCHKBJBAVELWSAKK7DL6S7EPBGJPMVLC7RD2NZWSCT6LRW3NOFQ7CRBD` (testnet).
- USDC SAC: `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`.

## Results

| Flow            | Result                                                                                                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SEP-45 web auth | Works end to end: a real JWT with `sub = C...`, validated through `__check_auth`.                                                                                                                                                                                   |
| SEP-24 withdraw | Works end to end: status `completed`, 5 in and 4.5 out, transaction `f793d5f623fd2b7816544ce930bc6d92d0b9b49844e8be54c4b5999db1a67c00`. The account sends a USDC SAC `transfer` to the muxed `M...` address encoding `(withdraw_anchor_account, withdraw_memo_id)`. |
| SEP-24 deposit  | Accepts `C...` and passes KYC, but the anchor's payout fails with `HostError: Error(Contract, #10)`. A classic G-address control with a trustline fails identically, so the bug is on the anchor side.                                                              |

## Gotchas

1. SEP-24 deposit requires `multipart/form-data`; `x-www-form-urlencoded` returns 500.
2. The Protocol 30 simulator produces `AddressV2` credentials (preimage type 10), while the test anchor's SEP-45 expects legacy credentials (type 9).
3. Re-simulate after attaching the signature so the fee includes the `__check_auth` cost.
4. Keep the testnet faucet (Friendbot, then XLM to USDC on the DEX, then the USDC SAC) as the demo fallback alongside SEP-24.
