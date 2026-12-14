# Step 3 · FPMM inside Market

Proposed v1 extension of [Market](../../contracts/market/src/lib.rs) under ADRs 0002, 0003, 0004, 0010, 0011 and 0015. One instance, one book, one pinned USDC SAC. Contract amounts are integer stroops.

## House liquidity and proposed budget

Under [v1 scope](../decisions/0002-v1-scope.md) and [ADR 0004](../decisions/0004-fpmm-over-clob.md), Delfos alone funds each pool. One bound house account receives inventory proceeds and fees and bears losses. No LP shares, later liquidity deposits, early exit, fee withdrawal, sweep, redirection or public inventory transfer.

**Proposal for Marcelo.** Seed **$250 per five-minute BTC round and $500 per event** in test USDC. Use **100 bps (1%)** for the demo so the inspector shows fees and their payout. A [$25 preview order](../../apps/web/src/components/panels.tsx) from 50/50 averages 52.89¢ per share on BTC or 51.72¢ on an event, including fees. At $125 the BTC entry rises to 55.05¢. A $1,000 event seed improves a $100 entry from 55.05¢ to 52.89¢ but doubles exposure through any dispute. Eight events and three unliquidated rounds tie up $4,750 in seeds or $8,750 with deeper events.

Keep seed budgets off-chain. Skip openings if unfunded. Informed traders can win almost the whole seed L, especially near a BTC fixing or when a clear favorite opens at 50/50.

For fixed trades, expected inventory loss is L minus the probability-weighted Yes, No and Void pool payouts conditional on those trades. Subtract accrued fees for net loss before network costs. A forecast needs a distribution of trades and results.

Example in test dollars. One $25 YES buy against $250 and no further trades. Assume 70% Yes after that order and 30% No for illustration. At 1% the house earns $0.25 and holds (227.4795269, 274.75). Expected payout is `0.7 × 227.4795269 + 0.3 × 274.75 ≈ 241.66`. The $8.34 inventory loss leaves **$8.09 expected net loss**, versus $8.41 at zero fees or $7.77 at 2%. A single $125 buy instead at 1% and the same odds costs $19.57 in expectation despite $1.25 in fees. The smaller example is no loss ceiling.

## Opening and closing

1. Fix the house provider (exclude Market itself, SAC and issuer) and 0–500 bps rate at construction. Only direct buys and sells incur fees. Split and merge remain free, so alternative routes can differ in cost.
2. Start Empty. `Open` means unresolved. Before cutoff the provider may `seed` once. Collect exactly L from it and issue L sets into reserves (L,L), with zero fees and no user credit. Require `0 < L < M`, where `M = MAX_SUPPLY = 2^60`. Gate split and merge until funded to protect seed headroom. Donations confer no rights.
3. The house verifies the instance, code, terms and [BTC opening fixing](../decisions/0005-price-resolution.md) where applicable before signing. The future factory must register only funded markets with the designated house provider. Factory, oracle and session implementation stay out of scope.
4. At cutoff close seed, split, merge, quotes and trades. Preserve resolution even when empty, the Void-only fixture and independence from SAC availability.
5. After `Final(result)` anyone may `redeem_pool()` in any claim order. Require both reserves positive and within their respective outstanding supplies (`Invariant`). After user payouts a losing or Void reserve can exceed backing. Burn all inventory once via `math::redeem`, mark Paid, clear fees and pay inventory proceeds plus fees to the fixed provider in one transfer. Failure leaves both retryable. No timeout or fallback. Use a provider able to receive the entire payment. Keep its personal claim separate.

## Interface

New deployments only. Signatures omit `Env` and show T in `Result<T, MarketError>`.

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

Append `provider` and `fee_bps` to `Config` and `Created`. Keep `state()` totals inclusive of inventory and backing exclusive of fees. Buy returns shares, sell returns net USDC and redeem_pool returns total USDC paid.

Keep codes 100–111 and host/SAC failures. Use `InvalidConfig` for invalid terms, `Arithmetic` for unrepresentable values and `Invariant` for broken books, product, coverage or missing pool storage. New errors follow.

- 112 `Unseeded` for an operation needing funded reserves on an empty pool.
- 113 `AlreadySeeded` for a second seed while open.
- 114 `DustTrade` for zero net input, gross proceeds or final output.
- 115 `ExpiredQuote` for `now >= expires_at` while trading is open.
- 116 `InvalidExpiry` for a deadline beyond cutoff.
- 117 `Slippage` for output below the positive minimum.
- 118 `PoolPaid` for repeated pool redemption.

Check trades in this order. Quotes skip inapplicable steps.

1. `InvalidOwner`, owner authorization, `Closed` (final or at/past cutoff), funded pool (Paid while open is `Invariant`).
2. `InvalidAmount` for nonpositive input or minimum, InvalidExpiry, ExpiredQuote, `SupplyLimit` for input > M.
3. `InsufficientPosition` for sales above outside supply or personal holdings, pricing including dust and issuance cap (`SupplyLimit`), slippage, custody.

Seed, split and merge check Closed before pool status. Seed requires provider authorization, rejects nonpositive input and gives SupplyLimit at L ≥ M. Check `Unresolved` before pool status on redemption.

Emit one Market event per successful mutation. New topics are the SDK event name then the indicated Address. Other fields form the data map. Use Outcome for outcome, i128 for amount, usdc_in, shares_in and paid, u128 for all other amounts (including usdc_out).

- `Seeded(provider)` carries `amount`.
- `Bought(owner)` carries `outcome, usdc_in, fee, net, shares_out, yes, no`.
- `Sold(owner)` carries `outcome, shares_in, gross, fee, usdc_out, yes, no`.
- `PoolRedeemed(provider)` carries burned `yes, no`, `result: Resolution`, `payout, fees, paid`.

Trade events report post-trade reserves. Never synthesize Split, Merge or user Redeemed events for private steps. Derive chart probability off-chain as `floor(10000 × no / (yes + no))` basis points while funded. [Cash-out](../decisions/0011-protocol-derived-ux-rules.md) uses the actual sell quote for that size. Count only successful ledger results.

## Quotes and authorization

Public quotes use live pricing without writes, SAC calls, owner checks or reservations. Both sell paths check outside supply. Execution also checks personal holdings.

Return `expires_at = now + min(30, cutoff - now)` in ledger Unix seconds after the open check. Default signed `min_out` to quoted output. With explicit tolerance t in 0–9999 bps use `ceil(output × (10000 - t) / 10000)`. Never silently refresh either limit. Enforce `now < expires_at <= cutoff` for any signed deadline. Quote age cannot be authenticated.

Require an eligible owner and `owner.require_auth()` on the exact trade, including outcome, input, minimum and deadline. Seed uses `config.provider.require_auth()`. Collecting requires the exact nested SAC transfer from signer to this instance for the full input. [Session spend](../decisions/0007-delegated-session-account.md) is gross USDC in. Seed is outside the session. Sell pays only the owner. Market directly authorizes its outbound SAC calls. Never accept a recipient argument.

Reprice before mutation. Require delivered shares or net USDC ≥ minimum and give improvements to the owner. Sandwiches can consume allowed tolerance or force rejection.

## Pricing and execution

Port [spike 4](../spikes/04-fpmm-math.md) into [Market math](../../contracts/market/src/math.rs). Use checked, dependency-free `no_std` arithmetic, the existing book and private set and coverage helpers. No self-calls. Let a be the selected reserve, b the other, k = ab and C backing. Check open coverage and `1 <= a,b <= C <= M` before and after pricing. Require post-trade product ≥ k only on buys and sells.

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
3. **Terms and storage.** Wire constructor, Config, Created, Empty, pool read and deployment fixtures. Keep FixtureRules. For void-only create and verify require `--provider` (public G/C address excluding Market, SAC and issuer, no secrets or aliases) and `--fee-bps` (integer 0–500). Validate inputs and replies via Effect Schema, forward both flags at creation, verify both fields and publish them in the manifest. Test invalid terms and fake-chain conflicts without overwriting a prior manifest. No automatic seed.
4. **Funding and liquidation.** Implement seed, funded gate, common fee-aware custody and redeem_pool. Fund World and adjust resolver, cap, balance and journal baselines. Check Seeded, unauthorized and duplicate seed, failed collection, donations, Unseeded on split/merge and empty expiry. Prove seed-only Void pays L once after a blocked payout retries. Separately split as provider and verify independent claims.
5. **Quotes.** Expose both read paths. Use fresh markets per example and fill (L=100, 200 bps). Buying YES for 10 quotes fee 1, net 9 and 17 shares. Split 17 sets on a fresh market and quote selling 17 NO for gross 8, fee 1 and net 7. Check unchanged state, Unseeded, expiry clamping, unavailable supply, M+1 and cutoff.
6. **Buy.** Wire signed gross transfer, credit, fees and Bought. After ticket 5’s YES fill leaves (92,109), split 17 sets. Without further fills, quote 10 in for 16 YES or 18 NO and 17 shares out of the position for net 7 (YES) or 6 (NO). Test changed signed bounds, missing transfer, wrong instance, replay, nonpositive minima, InvalidExpiry, expiry and cutoff equality, shared cap and failed debit. Claw back to `C <= B < C+F` and require Invariant on buy and merge until restored.
7. **Sell.** Wire signed debit, gross burn, net payment and Sold. Reject wrong signer and altered outcome, minimum or deadline with otherwise valid fills. Check InvalidOwner before auth, oversized input (M+1) before holdings, oversell, partial and full sale, gross-only minimum rejection and blocked payout rollback. Interleave another trader around a signed sale to prove rejection outside tolerance and live fill inside.
8. **Lifecycle proof.** Extend `journal.rs` and `solvency.rs` across 0 and 1–500 bps. Mix accepted and rejected trades with existing operations, donations, provider trades, time jumps, all results and shuffled claims including duplicate liquidation. Reconcile each prefix against independent cash flows, positions, reserves, supply, fees and the proof above. Check failed operations leave no state or event changes. Price by bounded binary search on product inequalities. Force asymmetric reserves and odd Void claims. Check PoolRedeemed including nonzero fees.
9. **Archival and close-out.** Extend `recovery.rs` past maximum TTL to restore funded inventory, fees and user claims, pay once and restore Paid without reopening. Verify trade TTL refresh below threshold and repeat liquidation rejection after a second archive. Update the existing README status and delete this spec.

## Primary references

[SDK 30.0.0][sdk] covers types, events and errors (lib.rs), time (ledger.rs), auth (address.rs), transfers (token.rs) and TTL (storage.rs). See host 30.0.1 [SAC][sac], [invoker auth][invoker] and [rollback][rollback], [archival][archive] and [CLI arguments][cli].

[sdk]: https://github.com/stellar/rs-soroban-sdk/tree/414dd7dd95e6798db7d23899f94187017e41077d/soroban-sdk/src
[sac]: https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/builtin_contracts/stellar_asset_contract/contract.rs#L186-L226
[invoker]: https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/auth.rs#L1221-L1235
[rollback]: https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/host/frame.rs#L530-L612
[archive]: https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival
[cli]: https://github.com/stellar/stellar-cli/blob/f2a7b74175c34585f3b30a1abf42a2d41cbcc390/cmd/soroban-cli/src/commands/contract/arg_parsing.rs#L169-L224
