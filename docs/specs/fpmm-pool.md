# Step 3 · FPMM inside Market

Proposed v1 extension of [Market](../../contracts/market/src/lib.rs) under ADRs 0002, 0003, 0004, 0010, 0011 and 0015. One instance, one book, one pinned USDC SAC. All amounts are integer stroops.

## Opening and closing

One provider funds a symmetric opening and bears the inventory risk. The provider also owns all trading fees. No LP units, later deposits, early removal, redirection, fee withdrawal, admin sweep or public inventory transfer. This avoids pricing later deposits and dividing fees or dust.

1. Bind the provider and fee rate immutably at construction. Require an eligible provider (exclude this Market, SAC and issuer) and a rate of 0–500 basis points per the [spike](../spikes/04-fpmm-math.md). Propose 0 for the demo until Marcelo sets a price. The rate applies only to direct buys and sells. Split, merge, seed and redemption remain free. Alternative routes through complete sets can have different costs.
2. Construct empty. `Open` still means unresolved. Only `seed` can open trading, before cutoff, once, with the configured provider's authorization. Collect exactly `L` from that provider, issue `L` sets into reserves, start at `(L,L)` with zero fees and no user credit. Require `0 < L < M` where `M = MAX_SUPPLY = 2^60`, leaving at least one net stroop of headroom. Donations confer no rights. Gate split and merge too until funded so a stranger cannot consume the seed's headroom.
3. A later factory should register only successfully funded markets and arrange the [opening fixing](../decisions/0005-price-resolution.md) before seeding BTC rounds. Step 3 has no oracle, factory or session logic. The provider checks the instance, executable, terms and opening prerequisites before signing. A missing seed leaves the market unusable for trading. Cutoff and resolution still work, even empty. Preserve the resolver-free Void-only fixture.
4. At or after cutoff reject seed, split, merge, quotes and trades. Keep resolution independent of SAC availability and provider cooperation. Only after `Final(result)` can anyone call `redeem_pool()`, before, between or after user claims. Burn the entire funded inventory once via the same `math::redeem` as a user, mark paid, zero outstanding fees and pay the fixed provider the inventory payout plus those fees in one transfer. A failed payment leaves both claims retryable. No timeout or fallback recipient. Use a provider able to receive the entire payment. Its personal position remains a separate claim, even on Void.

## Interface

New deployments only. Existing calls stay except the constructor and Config additions. Signatures omit `Env` and show T in `Result<T, MarketError>`. Use SDK contract types at the boundary.

```text
__constructor(rules_hash: BytesN<32>, cutoff: u64, resolver: Option<Address>,
              provider: Address, fee_bps: u32) -> ()
pool() -> Pool
seed(amount: i128) -> ()
quote_buy(outcome: Outcome, usdc_in: i128) -> BuyQuote
quote_sell(outcome: Outcome, shares_in: i128) -> SellQuote
buy(owner: Address, outcome: Outcome, usdc_in: i128, min_out: i128, expires_at: u64) -> u128
sell(owner: Address, outcome: Outcome, shares_in: i128, min_out: i128, expires_at: u64) -> i128
redeem_pool() -> i128

Outcome   = Yes | No
Pool      = Empty | Funded(Reserves) | Paid
Reserves  = { yes: u128, no: u128, fees: u128 }
BuyQuote  = { fee: u128, net: u128, shares_out: u128, expires_at: u64 }
SellQuote = { gross: u128, fee: u128, usdc_out: u128, expires_at: u64 }
```

Append `provider` and `fee_bps` to `Config` and `Created`. `state()` still includes all outstanding supply and only its backing. A funded pool can await redemption after finality. `Paid` means no inventory or fees remain. Buy returns shares, sell returns net USDC and pool redemption returns total USDC paid.

Use the existing error codes 100–111. Invalid terms give `InvalidConfig`. Reuse core guards and custody helpers. Use `InvalidAmount` for nonpositive inputs or minima, `SupplyLimit` for seed ≥ M, input > M or issue beyond M, `InsufficientPosition` for unavailable shares, `Arithmetic` for unrepresentable values and `Invariant` for broken books, reserves, product or coverage. Preserve host and SAC failures. Add these codes:

- 112 `Unseeded` for an operation needing funded reserves on an empty pool.
- 113 `AlreadySeeded` for a second seed while open.
- 114 `DustTrade` for zero net input, gross proceeds or final output.
- 115 `ExpiredQuote` for `now >= expires_at` while trading is open.
- 116 `InvalidExpiry` for a deadline beyond cutoff.
- 117 `Slippage` for output below the positive minimum.
- 118 `PoolPaid` for repeated pool redemption.

Check `Closed` before pool or deadline errors on open-time paths and `Unresolved` before pool errors on redemption. A paid pool while open is corrupt. Missing pool storage always fails closed.

Publish one Market event per successful operation. Keep existing topics. For new events use the SDK default name topic followed by the address in parentheses as a topic. Remaining fields form the data map. Amounts reuse the corresponding input or quote types.

- `Seeded(provider)` carries `amount`.
- `Bought(owner)` carries `outcome, usdc_in, fee, net, shares_out, yes, no`.
- `Sold(owner)` carries `outcome, shares_in, gross, fee, usdc_out, yes, no`.
- `PoolRedeemed(provider)` carries burned `yes, no`, `result: Resolution`, `payout: u128`, `fees: u128` and `paid: i128`.

Trade events report post-trade reserves. Never synthesize Split, Merge or user Redeemed events for private steps. Derive chart probability off-chain as `floor(10000 × no / (yes + no))` basis points while funded. [Cash-out](../decisions/0011-protocol-derived-ux-rules.md) uses the actual sell quote for that size. Count only successful ledger results.

## Quotes and authorization

Quotes are public calculations against the current open, funded book. They make no writes, issue no reservation and guarantee neither ownership nor transfer success. Use the same price and cap checks as execution. Reject a sell above the outstanding quantity outside the pool for that outcome, even in a quote. Execution also checks the signer's own position.

Return `expires_at = now + min(30, cutoff - now)` in ledger Unix seconds after the open check. Default the client's signed `min_out` to the entire quoted output. A client allowing explicit tolerance `t` in 0–9999 bps uses `ceil(output × (10000 - t) / 10000)`. Keep the original deadline and minimum through submission. Never silently refresh either. A custom signer may choose any deadline with `now < expires_at <= cutoff`. The contract enforces this signed deadline. It cannot authenticate quote age.

Require an eligible owner and `owner.require_auth()` on the exact trade, including outcome, input, minimum and deadline. Seed uses `config.provider.require_auth()`. Collecting requires the exact nested SAC transfer from signer to this instance for the full input. [Session spend](../decisions/0007-delegated-session-account.md) is gross USDC in. Seed is outside the session. Sell pays only the owner. Market directly authorizes its outbound SAC calls. Never accept a recipient argument.

Reprice on live reserves at execution. Enforce the minimum on shares delivered or USDC **after** fees, accepting equality and giving improvements to the owner. Complete checks before changing balances. A preceding trade can force rejection or consume allowed tolerance. A following trade cannot change the fill. Expiry and a floor bound exposure but do not prevent transaction ordering or sandwiches.

## Pricing and execution

Port the spike's dependency-free `no_std` arithmetic into [Market math](../../contracts/market/src/math.rs). Reuse its book, issue, retire, payout and coverage operations. Do not copy the spike's standalone Market or supply counter. No self-calls. Use checked integer operations throughout. Let `a` be the selected reserve, `b` the other, `k = ab`, and `C` the backing. Check open coverage and `1 <= a,b <= C <= M` before pricing and again on the resulting book. Require the post-trade product ≥ k on every buy and sell, never on seed or liquidation.

For positive amounts bounded by M, `f(z) = ceil(z × fee_bps / 10000)`. Compute ceilings by quotient plus one for a nonzero remainder. Reject dust. Never round fees out of backing.

**Buy for g USDC.** Set `fee = f(g)`, `d = g - fee`. Issue d sets into reserves subject to the shared cap. Keep `a' = ceil(k / (b + d))`, `b' = b + d`. Move `q = a + d - a'` selected shares from reserves to the buyer. This is the largest integer output preserving k since keeping one fewer share breaks it. Collect g, book d as backing and accrue the fee.

**Sell x shares.** Move x selected shares from the seller to reserves. Retire the largest feasible p sets from these combined reserves. Pay `p - f(p)` and accrue `f(p)`. The resulting reserves are `(a + x - p, b - p)`. Compute

```text
s = a + b + x
D = s² - 4xb = (a + x - b)² + 4ab
p = floor((s - ceil_sqrt(D)) / 2)
```

Use [u128::isqrt](https://doc.rust-lang.org/core/primitive.u128.html#method.isqrt), incrementing the root if its square is below D. The product difference `p² - sp + xb` decreases from positive to negative on `[0, min(a+x,b)]`, ending at `-k`. The smaller root bounds payment. Subtracting the ceiling gives exactly `floor(s - sqrt(D))`, so dividing by two and flooring gives the exact integer maximum. One more set violates k or empties a reserve. Fail on an invariant breach instead of decrementing in a loop.

**Width.** Check raw signed inputs and the headroom for issue before computing enlarged reserves. Check `x <= C - a` before sell math. Then `a+x <= M`, `s <= 2M`, `0 < D <= s² <= 4M² = 2^122`, `4xb <= 4M²` and even the rounded root is at most 2M. Products of reserves are ≤ `M² = 2^120`. Each moved holding fits its outcome supply. Void sums and twice backing fit 2M. Fee numerators are ≤ 500M and display or tolerance numerators ≤ 10000M. Compare positive minima without multiplying arbitrary ABI inputs. The deadline addition is at most cutoff.

**Custody.** Let F be accrued unpaid fees (zero outside Funded), B the actual SAC balance. Reconcile `C + F <= B` before every fund movement, including existing split, merge and both redemption routes. Centralize this in the existing backing check. Do not use an incoming deposit to cure a shortfall. A good quote can still fail custody. Validate the proposed book, new liabilities and exact expected balance before transfer. Collect before crediting. Burn or debit and store before paying. Verify the actual balance delta with the existing helpers. Propagate all errors so storage, transfers and success events roll back together.

F depends on turnover and has no M bound. Use checked u128 addition and require liabilities to fit nonnegative i128. Given valid prior coverage, even `C + F + M < 2^128`. Check signed `B + input` separately since donations can take B near `i128::MAX`. A sale decreases combined liabilities by net output. At liquidation payout ≤ C, hence payout + F ≤ B. Never saturate, sweep excess or count it as fees. A shortfall freezes money movement until replenished. Recipient restrictions can delay that recipient's payment without blocking resolution or other solvent claims.

## Proof and lifetime

Extend [ADR 0003](../decisions/0003-complete-sets-and-solvency.md) here under its custody assumption. Count each outcome as all personal positions plus its funded reserve **once**. Initially `Y = N = C = F = 0`. Seed and split increase Y, N, C and B equally. Merge decreases them equally. Transfers of inventory preserve totals. A buy increases Y, N and C by d, F by the fee and B by g. A sell decreases Y, N and C by p, increases F by the fee and decreases B by the difference. Thus until resolution `Y = N = C` and every operation preserves `B - C - F` except external balance changes. The product protects pricing. Complete sets protect solvency.

Resolution changes no balances. Treat the pool as one additional whole holding for payout. For Yes or No, burning a holding reduces winning supply and C by the same payout. On Void, burning `(y,n)` decreases `Y+N` by `y+n` and `2C` by only `2 floor((y+n)/2)`. Thus each prefix preserves the relevant winning total ≤ C or `Y+N <= 2C`. On pool redemption also deduct F from B and clear F. No order can exhaust another claim. After all claims, only donations and, on Void, one reserved stroop per pair of odd holding sums remain. Never combine the pool with the provider's personal position to round up.

Store `DataKey::Pool` beside Config and State in instance storage. Write Empty explicitly at construction, retain Paid permanently. Reuse `extend_instance` on every successful mutation, extending instance and code toward `max_ttl()` at the existing half-life threshold. Use `set_position` for touched persistent owners, extending nonempty balances and removing zero ones. No temporary claim or quote keys. Reads do not refresh TTL. Simulate with the full footprint including the SAC and carry the restore list into submission. Re-simulate on stale footprints and recheck signed limits. Archived state must be restored, never reinitialized.

## Implementation tickets

Land in order in one implementing PR. Each ticket must pass `bun run check`, `bun run test` and `bun run build`. Run `bun run lint` after each change. Keep proofs at the lowest public boundary. Extend existing cases, group input variants and use real signed auth and the pinned SAC. No deployment.

1. **Buy math.** Deliver the pure fee and buy transition, including headroom and both orientations. Prove monotonic output, positive reserves, nondecreasing product and failure at q+1 using independent product inequalities. Generate tiny, skewed and near-cap books with rates including 0, 200 and 500. Check `10000 × fee` is in `[z × fee_bps, z × fee_bps + 9999]`, including dust and exact division.
2. **Sell math.** Deliver the checked root and sell transition with the outside-supply guard. Prove monotonicity, product and maximality at p+1 against direct products. Compare with exhaustive feasible payments on small books. Exercise perfect and adjacent squares, cap edges, dust and immediate buy/sell without profit even at zero fee. Use the spike's 5,000 cases per pricing property. Locally mutate fee ceiling, buy division and root rounding separately and require each mutation to fail a property.
3. **Terms and storage.** Wire the constructor, Config, Created, Empty and pool read. Adapt both deployment fixtures and the void-only release scripts together. Require explicit public provider address and fee bps for create and verify, validate inputs and RPC output via Effect Schema, pass both constructor arguments, compare both fields and publish both in the manifest. Extend constructor and fake-chain conflict cases to reject invalid terms and preserve the prior manifest on mismatch. Release creates an unseeded instance without spending provider funds.
4. **Funding and liquidation.** Implement seed, the funded gate, common fee-aware custody and redeem_pool together before enabling trades. Update World, resolver tests and the journal baseline for a real funded provider. Adjust cap and balance expectations for L. Prove unauthorized or repeated seed, pre-seed split, donations, empty expiry and failed collection cannot create inventory. Show a seed-only Void returns exactly L once, with blocked payment retry and personal claims independent.
5. **Quotes.** Expose both read paths against funded state. Verify orientation and returned amounts with a small hand-priced fixture, using L=100 at 200 bps. Quoting 10 on YES gives fee 1, net 9 and 17 shares. Independently split 17 sets and quote selling 17 NO for gross 8, fee 1 and net 7. Check expiry clamped near cutoff, unavailable supply and the closed boundary. Confirm no book or position changes. Reuse the same fixture for fills.
6. **Buy.** Integrate the signed trade, exact gross transfer, position, fee and Bought event. Extend authorization cases with changed trade bounds, missing transfer, wrong instance and replay. Verify quoted equality, a moved price below the minimum, expired and cutoff equality, cap shared with split, and failed debit without a committed fill. With accrued fees induce `C <= B < C+F` via clawback and prove the old backing-only check would wrongly allow movement.
7. **Sell.** Integrate signed position debit, gross burn, net payment and Sold event. Show a gross-only minimum fails when net falls short, partial and full sales reconcile, overselling fails, and a blocked payout preserves shares and fees. Interleave another trader before and after a signed order to demonstrate rejection outside tolerance and the exact live fill inside it.
8. **Lifecycle proof.** Extend `journal.rs` and `solvency.rs` with independent cash flows, provider as trader, reserves and fees. Mix successful and rejected trades with existing operations, donations, time jumps, all results and shuffled claims including duplicate liquidation. Reconcile every prefix against positions, custody, total supply, fees, event deltas and the proof above. Use bounded binary search on product inequalities as an independent pricing oracle. Force asymmetric reserves and odd Void claims.
9. **Archival and close-out.** Extend `recovery.rs` past maximum TTL to restore funded inventory, fees and user claims, pay once and restore Paid without reopening. Verify trade TTL refresh below threshold and repeat liquidation rejection after a second archive. Update the existing README status and delete this spec.

## Primary references

Use the locked [SDK 30.0.0 types, errors and events][sdk], [authorization][auth], [ledger time][time], [token interface][token] and [storage and TTL][storage]. The [host 30.0.1 SAC][sac] checks the sender, [direct invoker authorization][invoker] covers payouts and [frame rollback][rollback] covers failed calls. See [state archival][archive] and [CLI constructor arguments][cli].

[sdk]: https://github.com/stellar/rs-soroban-sdk/blob/414dd7dd95e6798db7d23899f94187017e41077d/soroban-sdk/src/lib.rs
[auth]: https://github.com/stellar/rs-soroban-sdk/blob/414dd7dd95e6798db7d23899f94187017e41077d/soroban-sdk/src/address.rs#L249-L264
[time]: https://github.com/stellar/rs-soroban-sdk/blob/414dd7dd95e6798db7d23899f94187017e41077d/soroban-sdk/src/ledger.rs#L78-L91
[token]: https://github.com/stellar/rs-soroban-sdk/blob/414dd7dd95e6798db7d23899f94187017e41077d/soroban-sdk/src/token.rs#L136-L160
[storage]: https://github.com/stellar/rs-soroban-sdk/blob/414dd7dd95e6798db7d23899f94187017e41077d/soroban-sdk/src/storage.rs
[sac]: https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/builtin_contracts/stellar_asset_contract/contract.rs#L186-L226
[invoker]: https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/auth.rs#L1221-L1235
[rollback]: https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/host/frame.rs#L530-L612
[archive]: https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival
[cli]: https://github.com/stellar/stellar-cli/blob/f2a7b74175c34585f3b30a1abf42a2d41cbcc390/cmd/soroban-cli/src/commands/contract/arg_parsing.rs#L169-L224
