# Spike 1: testnet BTC/USD oracles

Decision it informs: [0005](../decisions/0005-price-resolution.md).

## Method

A 3-hour sampling run on December 11, 2026 (05:53–08:52 UTC) read BTC/USD from three testnet oracles every 30 seconds: 1,080 rows, 360 per source, 0 errors. The update interval is measured between consecutive distinct oracle timestamps; staleness is sample time minus oracle timestamp. A separate set of read-only simulations queried each source's history. The raw report is at `~/delfos-spikes/oracles/summary.md` on Marcelo's machine.

## Results

| Source    | Contract                                                   | Distinct updates | Median interval | Max interval | Max staleness | History                         |
| --------- | ---------------------------------------------------------- | ---------------- | --------------- | ------------ | ------------- | ------------------------------- |
| Reflector | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | 37               | 5.0 min         | 5.0 min      | 5.3 min       | `price(BTC, t)`, about 24 hours |
| RedStone  | `CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L` | 10               | 7.2 min         | 1.40 h       | 1.40 h        | Latest value only               |
| Chainlink | `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4` | 5                | 20.9 min        | 2.98 h       | 2.98 h        | `get_round` by round ID only    |

Cross-source divergence, (max − min) / median over simultaneous samples: max 0.616%, median 0.241%.

| Pair                   | Max    | Median |
| ---------------------- | ------ | ------ |
| Chainlink vs RedStone  | 0.502% | 0.088% |
| Chainlink vs Reflector | 0.596% | 0.205% |
| RedStone vs Reflector  | 0.616% | 0.140% |

## Interfaces

- **Reflector:** `resolution = 300` s, `history_retention_period = 86400` s. `price(BTC, t)` returns the record in force at `t`: the latest with timestamp ≤ `t` on the 300-second grid. `prices(BTC, n)` returns the latest records.
- **RedStone:** the deployed feed exposes `read_price`, `read_timestamp`, `read_price_and_timestamp` and `read_price_data`. `package_timestamp` is in milliseconds. No rounds or history.
- **Chainlink:** data feed proxy, BTC/USD `data_id` `01a0b4d920000332000000000000000000000000000000000000000000000000`. `get_round(data_id, round_id, 18)` reads past rounds; there is no lookup by timestamp, so finding the price at `t` means walking rounds back to the last one with timestamp ≤ `t`.

## Decision

Reflector is the primary source for **5-minute rounds** aligned to its 300-second grid. RedStone and Chainlink act as sanity checks when fresh, with a void threshold of about 1–1.5%.
