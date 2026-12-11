# Spikes

Throwaway validations run on Stellar testnet before December 14, 2026. Their code lives outside this repository and is not part of the build. These records keep only the verified facts that later work builds on.

| Spike                               | Question                                                          | Result                                                             |
| ----------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| [1](01-testnet-btc-oracles.md)      | How often do testnet BTC/USD oracles update, and keep history?    | Reflector every 5.0 min with ~24 h history; 5-minute rounds viable |
| [2](02-delegated-session-policy.md) | Can a session key trade within a custom policy without a passkey? | Yes, with a custom policy and separate context rules               |
| [3](03-sep24-sep45-c-address.md)    | Do SEP-24 and SEP-45 work with a smart account?                   | SEP-45 and withdrawal end to end; deposit blocked by an anchor bug |
| [4](04-fpmm-math.md)                | Is FPMM math safe in integer Rust without `U256`?                 | Yes, 40,000 property cases, zero stroops leaked                    |
