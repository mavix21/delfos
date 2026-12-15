# 0005. Reflector-primary price resolution with guards and void

Status: Accepted (2026-12-11). Refines the "median of three sources" design in the handoff with the measured feed behavior from [spike 1](../spikes/01-testnet-btc-oracles.md). Refined by [0017](0017-price-round-resolution.md), which fixes the round length, freshness window and void threshold.

## Context

SDF asks for a prediction market "with proper oracle guards". On testnet, Reflector updates BTC/USD exactly every 5 minutes and can return the price at a past time. RedStone and Chainlink update far less often (gaps up to 1.40 h and 2.98 h), so requiring all three at every fixing would void most rounds. Soroban timestamps are whole seconds.

## Decision

- BTC rounds last **5 minutes** and align to Reflector's 300-second grid.
- The `Resolver` takes each fixing from Reflector's `price(BTC, t)` at the grid timestamp. The opening fixing is recorded before trading opens; the closing fixing at the round's end.
- RedStone and Chainlink act as sanity checks whenever their latest value is fresh. If a fresh source diverges from Reflector beyond the void threshold (about 1–1.5%, fixed before listing), the round voids.
- The `Resolver` rejects stale, future-dated or missing observations. If no valid closing fixing exists by the grace deadline, the round voids.
- Every fixing records its sources, values and timestamps so anyone can reproduce the result.

## Consequences

- Rounds resolve on schedule without depending on slow feeds, while a broken or manipulated primary still triggers a void when a fresh check disagrees.
- Reflector's ~24-hour history lets the keeper deliver a late fixing for the exact grid timestamp.
- Chainlink history is readable only by round ID; RedStone exposes only its latest value. Neither is used for historical fixings.
- Reflector is a single primary; the receipt names it and shows which checks were fresh.
- In the spike, median staleness was 18.2 min for RedStone and 1.49 h for Chainlink, so many 5-minute rounds may resolve on Reflector alone with no fresh check.
- Open: the freshness window that makes a check count and the exact void threshold are fixed before listing. Settled by [0017](0017-price-round-resolution.md).
