# Binary Market core

Contract for build step 2. [Workspace, deployment and tickets](contracts.md) cover delivery. The binding rules are [complete sets](../decisions/0003-complete-sets-and-solvency.md), [internal positions](../decisions/0010-internal-position-balances.md) and the [pool](../decisions/0004-fpmm-over-clob.md).

One instance holds the underlying USDC for one question. Only split creates claims. Merge and redeem destroy them. No position transfers, allowances, admin withdrawals, upgrades, collateral substitutions or separate fee balances in this block.

## Interface and authority

Signatures omit the SDK environment. Use [contract types](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/attr.contracttype.html). Amounts are integer stroops throughout. `Position { yes: u128, no: u128 }` uses the same scale as USDC. `Resolution` has exactly `Yes`, `No`, `Void`. No user-supplied vector.

| Entry                                                                           | Successful effect                                                                                                                                                                                            |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `__constructor(rules_hash: BytesN<32>, cutoff: u64, resolver: Option<Address>)` | Set immutable config and empty books at creation. Require a future cutoff, nonzero rules hash and the pinned testnet asset below. A supplied resolver must be a deployed Wasm contract distinct from Market. |
| `config() -> Config`                                                            | Return the three constructor fields and `usdc: Address`.                                                                                                                                                     |
| `state() -> State`                                                              | Return `yes: u128`, `no: u128` outstanding across all holders, `backing: u128` and `finality: Finality`, which is `Open` or `Final(Resolution)`.                                                             |
| `position(owner: Address) -> Position`                                          | Return this owner's balances, zero if absent.                                                                                                                                                                |
| `split(owner: Address, amount: i128)`                                           | Owner authorizes. Pull exactly this much USDC from owner and credit owner both outcomes.                                                                                                                     |
| `merge(owner: Address, amount: i128)`                                           | Owner authorizes. Burn this much of both outcomes from owner and return the same USDC to owner.                                                                                                              |
| `resolve(result: Resolution)`                                                   | Require the stored resolver's authorization. Persist once. In the resolverless fixture only, anyone may record Void and no other result.                                                                     |
| `redeem(owner: Address) -> i128`                                                | Owner authorizes. Consume the entire position and pay owner. Return the amount paid.                                                                                                                         |
| `redeem_for(owner: Address) -> i128`                                            | Anyone may run the same redemption for owner. No recipient argument, caller reward or authority to spend from owner.                                                                                         |

`finality` is a tagged value rather than an `Option<Resolution>` because of [rs-soroban-sdk#1385](https://github.com/stellar/rs-soroban-sdk/issues/1385) ([0015](../decisions/0015-market-state-finality.md)).

Use [ledger time](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/ledger/struct.Ledger.html) in whole Unix seconds **at execution**. While unresolved, split and merge require `now < cutoff`. At equality and later only resolution can change the books until final. After resolution only redemptions can change them, without expiry. Reads stay available. Never derive finality from the clock. There is no second initializer or reopening path.

A resolverless instance is a labeled, void-only testnet exercise. Never list it or grant it a session. For real questions the [factory](../decisions/0009-shared-executable-factory.md) must admit only the approved executable, config and resolver, bind the canonical rules hash and ensure the opening fixing exists before price trading. Deploy only when ready to open. Resolver calls Market directly after enforcing [price guards and grace](../decisions/0005-price-resolution.md) or [event dispute and deadline](../decisions/0006-event-resolution.md), including the required Void fallback. Market trusts that code for correctness and liveness. A stalled resolver locks claims. No keeper override.

### Who signs

For every position mutation, reject Market itself, the SAC and the USDC issuer as owners with `101 InvalidOwner` **before** any owner authorization. On `split`, `merge` and `redeem` call [`Address::require_auth`](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/struct.Address.html#method.require_auth) on the owner with the complete invocation arguments. On `resolve` use the stored resolver as specified above. Never infer owner from a relayer, fee payer or transaction source.

- A signed split binds this instance, function, owner and amount **and** its nested SAC transfer from owner to this instance for exactly that amount. The [host](https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization) checks the invocation tree and replay protection. An isolated token transfer cannot authorize split.
- The SAC requires the sender's authorization. Market directly calling the SAC to pay from its own balance satisfies this via [direct invoker authorization](https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization#contract-invoker). The same rule lets the configured Resolver invoke Market directly. Neither path needs `authorize_as_current_contract`.
- `redeem` names the authenticated caller explicitly. `redeem_for` permits forced timing only, including clearing a worthless position. Both consume the same key. [Session policy](../decisions/0007-delegated-session-account.md) later permits only redeem, buy and sell on registered markets. Split and merge require full owner authority.

## Custody and arithmetic

Bind the [testnet network ID](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/ledger/struct.Ledger.html#method.network_id) and [Circle's testnet USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses) in the executable. The issuer is `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. Its [SAC](../spikes/03-sep24-sep45-c-address.md) is `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Check [`executable()`](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/struct.Address.html#method.executable) for `Some(Executable::StellarAsset)` and `decimals() == 7`. Symbol and decimals alone cannot identify USDC.

Use [`token::TokenClient`](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/token/struct.TokenClient.html) with `balance(&market)` and `transfer(&from, &to, &amount)`. Plain addresses convert to the client's muxed destination type without a memo ID. The [host transfer](https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/builtin_contracts/stellar_asset_contract/contract.rs#L206-L226) debits and credits in one call. No credit for direct sends.

1. One dollar equals 10,000,000 stroops. Reject nonpositive amounts before checked conversion to `u128`. Cap **total outstanding per outcome**, across owners and pool, and backing at `M = 2^60`. Check remaining headroom before addition. All book math uses checked operations. Convert payouts to `i128` with `try_from`. No casts, floats, wrapping or saturation. One transfer fits classic `i64` but the destination may lack capacity.
2. After authorization, read actual SAC balance `B` as a nonnegative checked value. Require `B >= backing` before any cash or position change, even a new split. Precompute the whole transition. For split require room for `B + amount` in `i128`, transfer in, verify the exact increase, then issue sets. For merge check both balances, burn and reduce backing **before** paying. Each split or merge changes both totals and backing by the same amount.
3. For redemption require a nonempty position `(y,n)`. Pay `y` for Yes, `n` for No, or `floor((y+n)/2)` for Void. Add before dividing, at most `2^61`. Burn **both** balances, decrement both totals and subtract only the payout from backing before paying. Zero is a successful burn with no SAC call. Odd sums leave half a stroop per owner reserved in aggregate. No sweep or last-claim bonus.
4. Verify the exact decrease for outgoing transfers and post-state coverage for all changes. Propagate every failure so the [host rolls back](https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/host/frame.rs#L592-L614) the invocation, including burns and nested transfers. Never catch a failed payout and return success. Unsolicited excess stays outside backing and supply.

[Issuer controls and trustlines](https://developers.stellar.org/docs/tokens/stellar-asset-contract) limit the guarantee. A frozen balance can block payment even when covered. Clawback, if enabled, can remove funds outside Market. On deficit fail closed, preserve claims and surface the shortfall by comparing state with SAC balance. A direct top-up can restore coverage without issuing claims. A failed recipient can retry after fixing their trustline. No claim depends on a successful batch.

### Solvency proof

Let `Y,N` be the sums of every unburned YES and NO balance including pool inventory once, `C` recorded backing and `B` actual USDC. Assume the SAC preserves custody between calls. At every successful transition require stored totals equal the sums by construction. Check counters on-chain in constant time and reconstruct sums independently in tests.

- Before resolution `Y = N = C <= B`. This starts at zero. Split and merge preserve equality and transfers of existing inventory preserve sums. Possible liabilities are `Y`, `N` and `sum_i floor((y_i+n_i)/2) <= (Y+N)/2`. All fit.
- Resolution selects exactly one of those obligations without moving funds. Thereafter require `Y <= C` for Yes, `N <= C` for No or `Y+N <= 2*C` for Void, always `C <= B`. Removing an owner reduces the winning total by exactly the payment. On Void, removing `s=y+n` reduces twice the backing by `2*floor(s/2) <= s`. Thus order cannot exhaust another claim. Losing balances no longer represent possible payouts.
- Two owners holding `(1,0)` and `(0,1)` leave one reserved stroop on Void. A single `(1,1)` pays one. Splitting a redemption would change rounding, so there is no partial redemption.

## Storage and receipts

Keep fixed-size Config and State in instance storage. Use persistent `Position(Address)` entries, removing a key only when both balances reach zero. Missing config or state fails closed. Never use temporary storage for claims. No holder scans.

On successful mutations extend [instance and code](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/storage/struct.Instance.html#method.extend_ttl) and each touched, surviving [persistent key](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/storage/struct.Persistent.html#method.extend_ttl) with threshold `max_ttl()/2` and target [`max_ttl()`](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/storage/struct.Storage.html#method.max_ttl) in ledgers. Untouched positions and SAC data age independently. [Simulate to include archived entries in the restore list](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival), fund rent via the submitter and resimulate stale footprints. If needed restore separately then simulate again. Archive failures must never be interpreted as zero or permission to reinitialize.

Reserve [Market error codes](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/attr.contracterror.html) by failure. Decode errors at the failing invocation, keeping host authorization, storage and SAC failures distinct. A [failed constructor](https://github.com/stellar/rs-soroban-env/blob/59925c1dd67ab98446a3cfabf02b8bc233a82be6/soroban-env-host/src/host/lifecycle.rs#L126-L150) can surface as host `Context/InvalidAction`. Assert rejected creation at that boundary, not a propagated Market code.

| Code                     | Condition                                                      |
| ------------------------ | -------------------------------------------------------------- |
| 100 InvalidConfig        | Invalid constructor fields, network, asset or fixture result   |
| 101 InvalidOwner         | Forbidden owner                                                |
| 102 Closed               | Split or merge at or beyond cutoff                             |
| 103 TooEarly             | Resolution before cutoff                                       |
| 104 AlreadyResolved      | Repeat resolution                                              |
| 105 Unresolved           | Redemption before finality                                     |
| 106 InvalidAmount        | Nonpositive input                                              |
| 107 SupplyLimit          | Amount exceeds global headroom                                 |
| 108 InsufficientPosition | Either balance cannot cover merge                              |
| 109 EmptyPosition        | Missing or already consumed position                           |
| 110 Arithmetic           | Checked conversion or arithmetic failed                        |
| 111 Invariant            | Missing books, deficit, wrong balance delta or broken coverage |

Publish one [typed Market event](https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/attr.contractevent.html) per successful change, separate from SAC events. Use the first symbol as topic and owner as second topic when present. Map data fields use the ABI types above, with `amount` and `paid` in `i128`. Use `#[contractevent(sparse = false)]` for `created` so the fixture emits the `resolver` key with a void value. Index only successful ledger events by emitting instance.

| Topics                           | Data                                              |
| -------------------------------- | ------------------------------------------------- |
| `created`                        | `rules_hash`, `cutoff`, `resolver`, `usdc`        |
| `split, owner` or `merge, owner` | `amount`                                          |
| `resolved`                       | `result`                                          |
| `redeemed, owner`                | `yes` and `no` (amounts burned), `result`, `paid` |

## Step 3 dependency on Market

Keep the pool inside this instance. Share private open-time and owner checks, exact SAC collection and payout, cap checks, complete-set issue and burn, position accounting, coverage checks and final payout math. Public split and merge always act on a single owner. Buy and sell compose the private operations atomically without self-calls or exposing an inventory transfer.

Give pool reserves their own key, never a user-redeemable address. Seed with a funded split at opening. A buy of `d` net stroops issues `d` sets to reserves then moves the quoted outcome to the buyer. A sell moves sold shares into reserves then burns `p` complete sets for `p` gross stroops to release. Only these set changes affect totals. Isolate fees from backing. Require positive reserves, unexpired quote, cutoff and net `min_out` at execution before committing any change.

Port the [spike 4](../spikes/04-fpmm-math.md) dependency-free `no_std` integer math and properties. Products fit `M² = 2^120`. Bound every larger intermediate separately. Round required reserves up and trader output down. Require post-trade product at least the old product. Never apply that check to seeding or final liquidation. Step 3 must bind the liquidity beneficiary before funding and redeem pool inventory once under the same final vector, outside user positions. Reconcile all reserves and any separate fee liabilities before enabling trades.
