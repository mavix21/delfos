# BTC price Resolver

Temporary design under [0002](../decisions/0002-v1-scope.md), before [MarketFactory #5](https://github.com/mavix21/delfos/issues/5). Delete in the implementing PR. One testnet Resolver shares one immutable fixing per grid time across BTC rounds. No Market changes, event mode, factory, services or deployment here.

## Rules to confirm before listing

[0005](../decisions/0005-price-resolution.md) fixes Reflector as primary on a 300-second grid. [Spike 1](../spikes/01-testnet-btc-oracles.md) saw RedStone and Chainlink gaps up to 1.40 and 2.98 hours. Both check the primary when fresh. Neither replaces it.

Freeze these proposals before listing. No caller overrides.

- **Length.** Issue #5 leaves five versus fifteen minutes open. Test both in pure rules. Admit only 300 seconds unless Marcelo supersedes 0005. Five favors live demos, fifteen gives more trading time.
- **Question.** “Will BTC be higher at the end than at the start?” Strictly higher means Yes. Lower or equal means No.
- **Guards.** Use 150 bps over a 300-second lookback. The spike saw up to 0.616% divergence. A real move since an older check can widen that gap. Allow 90 seconds to capture and fund the opening, leaving at least 3½ minutes to trade.

## Late prices and late callers

| Venue                | Prices                                                    | Missing data or delay                                                                                                                                                  |
| -------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Polymarket 5m][pm]  | [Chainlink 60s TWAP][rules] at both ends, no UMA dispute. | The [reporter][report] rejects missing or malformed slots. A later call reads the same timestamps. No timeout payout in that module.                                   |
| [Kalshi 15m][series] | CF Benchmarks BRTI, 60s averages.                         | [Terms][terms] give No on incomplete or absent data at expiration and ignore later revisions. [Rules 7.1–7.2][book] allow review for errors, a source change or delay. |
| [PancakeSwap][cake]  | Chainlink lock and close.                                 | Missing price or transaction stuck beyond the buffer can pause rounds and let users reclaim stakes.                                                                    |

**Choice.** Follow Polymarket's fixed timestamps. Give callers 900 seconds to record the exact close. This covers two missed five-minute retries within Reflector history and bounds the wait for late publication. Honor a stored close indefinitely. Otherwise Void at the deadline under 0005. A later read cannot prove earlier availability. Only a transaction can finalize. An outage favors neither outcome, and traded shares require the predefined Void payout instead of stake refunds or administrative review.

[pm]: https://polymarket.com/event/btc-updown-5m-1797292800
[rules]: https://docs.polymarket.com/concepts/resolution
[report]: https://github.com/Polymarket/polymarket-v2-external/blob/741f8bbe88c3f29a1c55d1248a3dd411f622f111/src/oracle/modules/reporters/ChainlinkReporterModule.sol#L205-L336
[series]: https://api.elections.kalshi.com/trade-api/v2/series/KXBTC15M
[terms]: https://assets.kalshi.com/contract_terms/CRYPTO.pdf
[book]: https://kalshi-public-docs.s3.amazonaws.com/regulatory/rulebook/Kalshi%20DCM%20Rulebook%20v.1.32.docx.pdf#page=64
[cake]: https://docs.pancakeswap.finance/play/prediction/prediction-faq

## Testnet sources

Pin feeds and identifiers in code. Verify [testnet](../../contracts/market/src/collateral.rs). Use minimal clients matching deployed Wasm under `soroban-sdk =30.0.0`.

- **Reflector.** [Testnet configuration](https://orchestrator-testnet.reflector.network/config) and [Stellar's deployment list](https://developers.stellar.org/docs/data/oracles/oracle-providers) identify external exchanges `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`. The [SEP-40 interface](https://reflector.network/docs/interface) takes `price(Asset::Other(Symbol("BTC")), t: u64) -> Option<PriceData>`, with `price: i128` and `timestamp: u64` in seconds. Require `base() = Other("USD")`, `decimals() = 14` and `resolution() = 300` at capture. History spans about 86,400 seconds. Reject prior ticks. Never use `lastprice`.
- **RedStone.** Use the [listed BTC/USD feed](https://developers.stellar.org/docs/data/oracles/oracle-providers#redstone) `CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L`. [Feed](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/main/packages/stellar-connector/stellar/contracts/redstone-price-feed/src/lib.rs), [data](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/main/packages/stellar-connector/stellar/common/src/lib.rs) and [scale](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/main/packages/stellar-connector/stellar/contracts/redstone-price-feed/src/config.rs) specify `read_price_data() -> Result<PriceData, Error>`, `price: U256`, `package_timestamp: u64`, `write_timestamp: u64` in milliseconds, `decimals() -> u64` expected 8. Use package time for freshness. Keep write time for audit. This feed exposes only the latest value.
- **Chainlink.** [Stellar Data Feeds](https://docs.chain.link/data-feeds/stellar) are available directly on Soroban. Call the [testnet proxy](https://docs.chain.link/data-feeds/stellar/using-data-feeds-off-chain) `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4` with BTC/USD `data_id` hex `01a0b4d920000332000000000000000000000000000000000000000000000000` decoded to 32 bytes. Its [Rust interface](https://docs.chain.link/data-feeds/stellar/using-data-feeds-on-chain) is `latest_round(data_id: BytesN<32>, decimals: u32) -> Result<Round, ProxyReadError>`. Request 18. Keep `answer: I256`, `round_id: u64`, `timestamp: u64` in seconds. History requires `get_round` by ID.

## Time and evidence

Use ledger Unix seconds `now`, even across ledgers sharing a second. Require `start % 300 == 0`, `end = start + length`, `cutoff = end`. Check additions including deadlines. Never shift either fixing to publication or transaction time.

1. Anyone can call `fix(t)` for a nonzero grid point in `[t, t + 900)`. Return existing records unchanged even after expiry. Reject early, off-grid or expired new captures before reading feeds. Only the first 90 seconds allow opening a market.
2. Require Reflector metadata as above, a positive representable price and `timestamp == t` with `t <= now`. None, invalid data or recoverable failure leaves the slot empty for retry.
3. Read both latest checks atomically. Freshness is relative to the fixing even on retry. Require `t - 300 <= observed < t + 90` and `observed <= now`. Compare RedStone in milliseconds using widened bounds times 1,000. First tag zero timestamps, future write time or invalid scale/value Invalid. Otherwise tag observations beyond now Future, below the window Stale or at/above its upper bound Late. Exclude these checks. A post-window price cannot veto a historical fixing.
4. Use fallible SDK calls. Only `ScErrorType::Contract` from a check maps to `Unavailable(code)`, including a missing round. Inspect the error type even for `Err(Ok(err))` with SDK `Error`. Read RedStone data before decimals and stop that check on a contract error. Recoverable host aborts and decode failures yield `CheckReadFailed`. Fatal budget or footprint failures abort. Re-simulate. A caller cannot suppress a check by starving the transaction. Persistent read failures can cost the opening or cause deadline Void.
5. Compare independently to Reflector. Record each fresh check as agreeing or divergent. Either divergence seals the fixing as divergent even if the other agrees. With no fresh checks a valid primary stands alone. Persist and emit once. A later caller cannot replace a divergent fixing.

A caller can race a new update. Delay may hide a veto if a newer check overwrites it. Keep an independent keeper at each boundary. Preserve excluded observations in receipts and never claim historical agreement. Feed operators and upgrades remain trusted. Without fresh checks a bad primary can decide the round.

### Exact comparisons

Normalize positive BTC/USD values to 18 decimal places. Keep price units separate from USDC stroops. Convert Reflector to `u128` and multiply by 10,000 to obtain `P`. Require `P <= u128::MAX / 10_000` so the comparison fits. For RedStone use `U256::to_u128` and multiply by 10,000,000,000. For positive Chainlink use `I256::to_i128` then checked conversion to unsigned. Check positivity before narrowing. A fresh positive check too large to narrow or scale exceeds every permitted primary by more than the band and is divergent. Preserve its raw value.

For representable check `Q`, diverge iff `P.abs_diff(Q) > floor(P * 150 / 10_000)`. Use checked integer operations. This is exact for integer differences and excludes equality. At $100, $98.50 and $101.50 pass. One unit at 18 decimals farther out fails. Compare the original positive Reflector integers for direction. No rounding to cents, floats or median.

## Interface and ownership

Proposed public calls omit `Env` and the outer `Result<_, ResolverError>`. Use tagged contract enums per [0015](../decisions/0015-market-state-finality.md). Match [Market's types](../../contracts/market/src/types.rs) on the wire without exporting Market entry points from the Resolver Wasm.

- `__constructor(factory: Address, provider: Address, length: u32) -> ()` once on testnet. Require `length == 300` and a deployed Wasm factory distinct from Resolver. Exclude Resolver, the pinned USDC SAC and issuer as provider. Market also excludes itself.
- `config() -> Config` returns constructor terms, pinned sources, scales, feed ID, grid, lookback, band, 90s opening/check limit and 900s capture grace.
- `fix(t: u64) -> Fixing` captures or returns the record. `fixing(t: u64) -> Fixing` only reads it.
- `bind(market: Address, start: u64) -> ()` requires the stored factory's `require_auth()` before any target call. `round(market: Address) -> RoundTerms` reads the binding.
- `resolve(market: Address) -> Resolution` takes only a bound market. All reads, capture and resolution are permissionless.

### Opening through the future factory

1. Capture start first. Retry missing data until +90. Skip unfunded, expired or divergent openings. No funded market exists to void. A later capture can still close the previous round.
2. The house checks the committed fixing, predicted instance, executable, terms and funding before signing the factory creation with its exact seed and SAC transfer subtree. Make creation, binding, seed and registration atomic. The factory admits only its designated Resolver and [shared Market executable](../decisions/0009-shared-executable-factory.md), one listing per slot. It creates [Market](../../contracts/market/src/lib.rs) with `(rules_hash, end, Some(resolver), provider, fee_bps)`. Never use the void-only fixture path.
3. Factory directly calls `bind` while `start <= now < start + 90`. Require the accepted stored opening. Check [config, state and pool](../../contracts/market/src/lib.rs) for this Resolver, end, house, matching rules hash, `State::default()` (Open with zero book) and `Pool::Empty`. Reject duplicate binding. The factory vouches for the executable and canonical question. Resolver recomputes the proposed hash, SHA-256 of Soroban ScVal XDR via `ToXdr` of the ordered tuple `(Symbol("btc_higher_v1"), resolver: Address, start: u64, end: u64, provider: Address, fee_bps: u32)`. The version binds the strict question and this immutable Resolver pins the policy. Publish that preimage with the listing.
4. Factory calls `seed` with provider authorization, checks Funded and only then registers for `is_market`. Propagate every failure to roll back creation. Market already gates trading and split/merge on funding. Keep the $250 test USDC seed (2,500,000,000 stroops), 100 bps demo fee and off-chain budgets in #5. Never sign a standalone seed for an unbound instance.

### Closing and finality

Require a binding and its accepted opening before calling the target. Reject a final Market, then reject `now < end`. Open at cutoff means trading closed and resolution pending. Use a recorded end fixing first, regardless of delivery delay. If absent before `end + 900`, run the same capture logic internally, retrying failures in a new transaction. At or after that deadline never query the feeds or backfill the slot.

| Evidence                                               | Result | Reason       |
| ------------------------------------------------------ | ------ | ------------ |
| No end fixing at deadline, including no caller in time | Void   | MissingClose |
| Recorded divergent close                               | Void   | Divergence   |
| Valid close above opening                              | Yes    | Higher       |
| Valid close at or below opening                        | No     | NotHigher    |

Call [`Market.resolve(result)`](../../contracts/market/src/resolution.rs) directly. Soroban authorizes the direct invoking contract for Market's `resolver.require_auth()`. No forwarded user authorization, admin override, caller-supplied result or arbitrary callback. Propagate Market failure to roll back this invocation including any new fixing and events. A previously committed fixing survives. Re-read `state().finality` and require `Final(result)` before emitting success. Market alone owns finality and [payouts](../decisions/0003-complete-sets-and-solvency.md). Resolution changes no shares, reserves, fees, backing or held USDC. Void pays each whole position `floor((yes + no) / 2)`, with pool fees separate.

### Storage, receipts and errors

- Instance holds immutable Config. Persistent `Round(market)` holds `RoundTerms { start, end, rules_hash }`. Persistent `Fixing(t)` holds `{ t, captured_at, ledger, primary, redstone, chainlink }`. Store the raw typed records above, including primary time. Each check is tagged with its classification and record or `Unavailable(code)`. Retain actual scale when returned. Source identity comes from Config and named fields. Divergence is derived from the two tags. No mutable last price, temporary keys, mirror finality, removal or reset.
- Extend instance/code and touched persistent records on construction, new capture, binding and every successful resolution, including MissingClose and delivery of a stored close. At resolution refresh Round, start and any existing end fixing. Follow [Market](../../contracts/market/src/storage.rs) with threshold `max_ttl / 2`, target `max_ttl` in ledgers. Simulate with [archived entries restored](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival), including code and dependencies. Failed restoration aborts. Never interpret archival as a missing close, new binding or fresh listing.
- Emit typed `Fixed(t topic, fixing)`, `Bound(market topic, terms)` and `Finalized(market topic, start, end, result, reason)` only on committed transitions. Join by Resolver address and grid time. Market still emits `Resolved`. Read confirmed ledger state for the receipt. A missed capture alone cannot prove an oracle outage.
- Proposed error codes are 200 `InvalidConfig`, 201 `InvalidTime` (zero, off grid or overflow), 202 `TooEarly`, 203 `WindowClosed`, 204 `MissingFixing` (read or bind), 205 `PrimaryUnavailable` (retry), 206 `CheckReadFailed` (recoverable invocation or decoding fault), 207 `DivergentOpening`, 208 `AlreadyBound`, 209 `MarketMismatch`, 210 `Unbound`, 211 `AlreadyFinal`, 212 `Invariant` (broken binding, missing committed opening or unexpected finality). Preserve host authorization failures, fatal host errors and Market errors. A committed Void is a successful Resolution.

## Implementation tickets and proof

Land in order. Run `bun run lint` after each change and `bun run check`, `bun run test`, `bun run build` before each commit. Follow [Testing](../../CODING_STANDARDS.md). Group distinct boundary failures as named cases. Use real authorization, the real Market and pinned test SAC, with doubles only at external boundaries. No live network dependency.

1. **Schedule and arithmetic.** Add the Resolver workspace crate and pure `no_std` rules. Accept both schedules in pure rules, reject overflow and off-grid starts. Prove strict direction down to one raw unit, tie and both band edges. Property-test comparison against independent widened cross multiplication including the largest supported P.
2. **Configuration and clients.** Build separate locked Market and Resolver Wasm artifacts with the pinned CLI. Expose immutable config and typed oracle adapters. Prove InvalidConfig for wrong network, self or non-Wasm factory, each excluded provider and unsupported lengths including 900. Decode independent fixtures at 14, 8 and 18 decimals, including negatives and oversize positives. Distinguish Unavailable on contract error from CheckReadFailed on host abort or malformed reply. Inspect exports for accidental Market functions.
3. **Capture.** Implement `fix`, `fixing`, storage and Fixed. Prove early and expired failures, previous-tick/None retry to exact, future primary rejection, zero and invalid metadata, both checks stale or missing, lookback equality, one millisecond future, veto at +89 versus Late at +90 on delayed capture, each check alone vetoing and no replacement after a feed changes. Decode the receipt to reconstruct a disputed fixing.
4. **Opening.** Implement `bind`, `round` and Bound. Use a test factory contract to exercise direct invoker auth and the atomic flow. Prove outsider, wrong terms, funded pool, missing/divergent opening, duplicate and late binding rejection. A failed signed seed leaves no binding or registration. A successful seed enables a real trade.
5. **Closing.** Implement permissionless `resolve` and Finalized. Test against Market in Resolver's integration suite. Prove cutoff equality, Open during retries, all four reasons, first call at +899 using the exact tick despite newer prices, no capture at +900, stored close delivered later, adjacent rounds sharing a veto, two callers and rollback on failed Market resolution. Check exact finality, unchanged book and one Void redemption with separate pool fees.
6. **Recovery and release.** Advance past maximum TTL as in [recovery](../../contracts/market/tests/market/recovery.rs). Restore a captured but undelivered close, finalize once, archive again and recover identical evidence with replay rejected. Verify TTL renewal for restored evidence and for MissingClose without creating a fixing. Update existing run instructions and delete this spec in the implementing PR.

## Deployment notes for Marcelo

No deployment here. Use Stellar CLI 30.0.1 and locked builds. Before funding, compare the testnet contract specs, identities, feed ID, units and metadata to the pinned clients. Simulate the worst capture plus resolution and the creation path within ledger resource limits. Record executable hashes and network in release artifacts. After #5, precompute the Resolver address from deployer and salt for the factory configuration, deploy factory then Resolver. Factory verifies Resolver code at listing because the predicted address has no code at factory construction. Verify both directions before funding. Keep the existing void-only deployment workflow separate.

Keeper retries promptly within each window and submits resolution even after a missed close. Confirm finality before display. Monitor missed captures, check coverage, feed changes and TTL. Stop new listings on incompatibility.
