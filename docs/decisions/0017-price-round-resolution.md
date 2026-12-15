# 0017. Price rounds resolve from shared fixings bound by the factory

Status: Accepted (2026-12-14). Refines [0005](0005-price-resolution.md) with the round length, freshness window and void threshold it left to be fixed before listing.

## Context

A round needs rules that no caller can bend: which price counts, how late it may be recorded and who may attach a market to it. [Polymarket](https://github.com/Polymarket/polymarket-v2-external/blob/741f8bbe88c3f29a1c55d1248a3dd411f622f111/src/oracle/modules/reporters/ChainlinkReporterModule.sol#L205-L336) reads fixed timestamps however late it is called and has no timeout payout. Delfos also reads fixed timestamps but bounds the wait, because shares already traded need a predefined payout, not a stake refund or an administrative review.

## Decision

- **Round.** 5 minutes (300 s), starting on a nonzero multiple of 300. The question is "Will BTC be higher at the end than at the start?" Strictly higher resolves Yes. Lower or equal resolves No.
- **Fixing.** One immutable record per grid time `t`, shared by every round that starts or ends there. Anyone can capture it while `t <= now < t + 900`. Only the first 90 s allow listing a market. A recorded fixing is honored forever and never replaced.
- **Primary.** Reflector `price(BTC, t)` with timestamp exactly `t`, USD base, 14 decimals and resolution 300. Never `lastprice`.
- **Checks.** RedStone and Chainlink count only when fresh: `t - 300 <= observed < t + 90` and `observed <= now`, where `observed` is RedStone's package timestamp or Chainlink's round timestamp. Either one differing from the primary by more than 150 basis points, compared as integers at 18 decimals, seals the fixing as divergent. A contract error from a check records it as unavailable. Any other read failure records nothing.
- **Resolution.** Anyone can resolve a bound market once it reaches its end. A recorded closing fixing decides it, however late the call. Without one the call captures it before `end + 900`, and after that reads no feed.

| Closing evidence                        | Result |
| --------------------------------------- | ------ |
| None by `end + 900`                     | Void   |
| Divergent fixing                        | Void   |
| Primary above the opening primary       | Yes    |
| Primary at or below the opening primary | No     |

- **Factory.** The Resolver is constructed with one factory, which must be deployed Wasm, the house provider and the length. Only that factory binds a market to a start, while `start <= now < start + 90`, against a recorded opening that is not divergent. The market must name this Resolver, `end = start + 300`, that provider and the canonical rules hash, and be open with an empty pool.
- **Rules hash.** SHA-256 of the Soroban XDR of `(Symbol("btc_higher_v1"), resolver, start, end, provider, fee_bps)`.
- **Listing.** The factory creates the market from the shared executable ([0009](0009-shared-executable-factory.md)), binds it, seeds it and registers it in one atomic call, once per start. The house never signs a standalone seed for an unbound market. The listing publishes the rules hash preimage.
- **Deployment order.** The Resolver requires a deployed factory, so the factory is deployed first with the Resolver's precomputed address and verifies the Resolver's code at listing.

## Consequences

- A missing or divergent opening means no market. A missing or divergent close voids it. There is no admin override or caller-supplied result.
- Reflector, the check operators and their upgrades stay trusted. With no fresh check, a wrong primary decides the round.
- A caller can capture before a newer check arrives, so a keeper should capture at each grid time. Excluded observations stay in the record.
- A capture that keeps failing can cost the opening or void the round.
- A different round length, window or threshold needs a new record and a new Resolver.
