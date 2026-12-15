# 0018. One immutable factory per market mode

Status: Accepted (2026-12-15)

## Context

[0009](0009-shared-executable-factory.md) gives the session policy one registry to trust. BTC rounds bind to the price Resolver ([0017](0017-price-round-resolution.md)), but the event Resolver ([0006](0006-event-resolution.md)) is not built. A combined factory would wait for both binding interfaces, and a mutable resolver directory would let an admin redirect future listings.

## Decision

- Each market mode gets its own immutable `MarketFactory`, with no admin, upgrade or forwarding entry point. The BTC factory ships first. The event factory follows once event resolution is built.
- Each factory fixes its provider, Resolver, Resolver and Market code hashes and fee at construction. The fee may be 0 to 500 basis points; the demo release uses 100.
- Factories share only `is_market(addr)` and the `Listed` event. Lookups and listing terms stay specific to the mode.
- The BTC factory derives the Market address from the start and stores only the start and seed under that address. Each Market keeps separate custody so a balance shortfall or freeze in one round cannot block payouts in another. Listings, fixings, bindings and positions use persistent storage with the network minimum lifetime. Shared code, instances and the executable reference are maintained independently of round calls.
- The event factory's address is reserved from a controlled deployer and salt before the session policy is deployed. The policy checks the BTC factory first, then the event factory once it exists.

## Consequences

- The release operator must check shared lifetimes and renew them before expiry. After archival, simulate and restore required entries before proceeding. An archived record is never an absent record.
- BTC listings stay live and unchanged when event markets arrive.
- The session policy, keeper and indexer trust each released factory address on its network.
- The session policy trusts the reserved deployer to install exactly the reviewed event factory code and terms at that address. If that trust is broken or the address is never used, event support needs a new session policy and fresh session grants.
