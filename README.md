# Delfos

Delfos is a peer-to-peer prediction market for everyday people, built on Stellar and settled in USDC. You add money in your local currency and confirm each buy and cash-out with your passkey. Every result can be checked on Stellar.

## Who it is for

Football, sports, crypto and news fans who live on their phones, starting with Latin America and other emerging markets.

## Approach

- **Crypto friction:** Use local currency through SEP-24 anchors. See dollars and confirm each trade with a passkey. Delfos covers network fees. Once the browser remembers your account, checking Cash needs no prompt.
- **Cold start:** Each market runs a Fixed Product Market Maker over complete sets backed 1:1 by USDC: instant prices, early cash-out and provable solvency.
- **Weak oracles:** On-chain resolution anyone can audit. Price rounds use Reflector with RedStone and Chainlink as sanity checks, staleness and divergence guards and automatic void. Events use bonded optimistic proposals.
- **Dead feeds:** Live 5-minute BTC rounds that resolve in front of you, plus football matches.
- **Consumer UX:** Mobile-first interface in English and Spanish, with plain words instead of crypto jargon.

## See it on Stellar

Delfos runs on Stellar testnet with test USDC. Open [delfos.mavix.workers.dev](https://delfos.mavix.workers.dev), choose **Try with test money** and buy: the receipt links to your transaction. [Delfos on Stellar](https://delfos.mavix.workers.dev/stellar), linked at the foot of every page, lists the contracts below and your own account.

- [`MarketFactory`](contracts/factory): opens a `Market` for each BTC round. Testnet ID: [`CB2RVHXSWI6OTAD3KJGCUHPLHNR2GIK5U26LNV6AX4FVHZERB4XV2FXW`](https://stellar.expert/explorer/testnet/contract/CB2RVHXSWI6OTAD3KJGCUHPLHNR2GIK5U26LNV6AX4FVHZERB4XV2FXW)
- [`Resolver`](contracts/resolver): decides BTC rounds from price feeds. Testnet ID: [`CAEF7J4ZAOAU76R5BO2ABY73XPDUPWFMQ5ORO6C7RS3DEWZ4ZYBJDEW5`](https://stellar.expert/explorer/testnet/contract/CAEF7J4ZAOAU76R5BO2ABY73XPDUPWFMQ5ORO6C7RS3DEWZ4ZYBJDEW5)
- [`EventFactory`](contracts/event-factory): opens a `Market` for each match. Testnet ID: [`CDUXIVO3IQVCGTREHCNCUDM7SAV4HCHWWUWPJEP3BP4QAX4YIRTZFS4R`](https://stellar.expert/explorer/testnet/contract/CDUXIVO3IQVCGTREHCNCUDM7SAV4HCHWWUWPJEP3BP4QAX4YIRTZFS4R)
- [`EventResolver`](contracts/event-resolver): decides matches with bonds and challenges. Testnet ID: [`CDUTM5K5TZVPKRAGY3QS4DAZIAIKIHAZFZOA55PYFTWKWK2TP3JUIEIN`](https://stellar.expert/explorer/testnet/contract/CDUTM5K5TZVPKRAGY3QS4DAZIAIKIHAZFZOA55PYFTWKWK2TP3JUIEIN)

Every round and match has its own [`Market`](contracts/market), linked from its page. Delfos also calls [test USDC](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA), OpenZeppelin's [passkey verifier](https://stellar.expert/explorer/testnet/contract/CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F) and the [Reflector](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63), [RedStone](https://stellar.expert/explorer/testnet/contract/CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L) and [Chainlink](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) price feeds.

Example transactions:

- **A BTC round** ([its page](https://delfos.mavix.workers.dev/rounds/CBYBLYZKNBDSQE6SWNTUZJU2ER7DW2KABPUUIF27H4OO677CUHAJLICB)): [opened](https://stellar.expert/explorer/testnet/tx/8d00fb83864ee893f50eb94d3b8b09718e1602fbab60e29f7f4e102ebe4ba3b9), [a passkey buy](https://stellar.expert/explorer/testnet/tx/ca31de1ec5cbc88a5daf832ebf16a4f0035597058cb8b29d5f0caa8f7dbf15af), [a cash-out](https://stellar.expert/explorer/testnet/tx/15d969dd135f762593e39a0d098be985bc20ae767a20492dab30ab38f19245b8), [result](https://stellar.expert/explorer/testnet/tx/57732a75c127d1f5ac5c1b0716f91ad6d92613be48913821bb341b5c7245e4b5), [payout](https://stellar.expert/explorer/testnet/tx/fe7830d50667b4255145728e2327eadd8587c5d3ec1d7c44d68be0aefccb922d)
- **A match** ([its page](https://delfos.mavix.workers.dev/markets/CDIGHKQBCS7FIOCSKLEVJXOCPFNASY5GVNGDLXJPRQSSVUUTTXETRLLI)): [opened](https://stellar.expert/explorer/testnet/tx/92eaaa19d531f90e4f79a5b04e981c14adbbe792d0c6ae4c6a2d7248a204f697), [a passkey buy](https://stellar.expert/explorer/testnet/tx/00d70e5a3404c9d730546061ae6b0e6e6346892acb7daedf7611adc5090c1dbe), [result](https://stellar.expert/explorer/testnet/tx/6ec590bb96f49a718210e58a9218575699a38a79d71993da9776f268fa1cc399)
- **Cash through SEP-24**: [deposit](https://stellar.expert/explorer/testnet/tx/f5781f2fac3d78b88887622957490d04421956608cd1c80a2dff5371346cc764), [withdrawal](https://stellar.expert/explorer/testnet/tx/77f68246589d96f012c54979725f44c5092f2c668668aaa5a546460c425a1c3b)

`stellar contract fetch --network testnet --id <ID> | shasum -a 256` prints a contract's code hash. It matches the one recorded in [`testnet-btc.json`](contracts/deployments/testnet-btc.json) or [`event-plan.json`](contracts/event-plan.json).

## Architecture

```
Phone (passkey) ──► Web app (TanStack Start on Cloudflare Workers)
                        │
                        ├─► Relayer: sponsors fees, testnet faucet
                        ├─► Keeper (Cron Triggers + Durable Objects): opens, fixes and settles rounds, redeems for winners
                        └─► Indexer (Neon Postgres): charts, portfolio, history
                        │
Stellar (Soroban) ◄─────┘
  MarketFactory ─ creates each Market from one shared executable
  Market        ─ USDC SAC collateral, complete sets, FPMM pool, redeem
  Resolver      ─ price mode (Reflector + RedStone/Chainlink guard) and event mode (bond, challenge, arbiter)
  Smart account ─ OpenZeppelin account with one owner passkey and Smart Account Kit
Anchors ─ SEP-24 deposit and withdrawal, SEP-45 web auth for C-addresses
```

Stack: Bun, Turborepo, TanStack Start, Cloudflare Workers, Neon Postgres, Effect, Soroban contracts in Rust, Smart Account Kit, SEP-24 and SEP-45, `oxlint` and `oxfmt`, Paraglide (EN/ES).

## Status

The TanStack Start app in `apps/web` opens on the live BTC round at `/`. `/markets` lists the BTC round and Premier League matches open to trade, and each match page shows the question, prices, the trade form and how the result is decided. `/results` lists finished markets, and `/rounds/<market>` shows how a round ended and how its price was checked. `/portfolio` shows Cash, positions, cash-out quotes and settled activity. `/stellar` links to every contract and to the customer's account. Only `/preview` uses sample data. `@delfos/ui` holds the shared components, fonts and Tailwind v4 theme.

`Market` holds complete sets, the FPMM pool with its single house seed, resolution and redemption. `Resolver` resolves BTC rounds from Reflector, checked by RedStone and Chainlink ([0017](docs/decisions/0017-price-round-resolution.md)). `MarketFactory` creates, binds, seeds and registers each round's Market in one call ([0018](docs/decisions/0018-one-factory-per-market-mode.md)). In `contracts`, `bun run release:testnet` deploys the BTC pair, checks it against the live feeds and renews its shared storage lifetimes.

The keeper captures the prices each round needs, lists it while the feeds match the release, resolves it, pays every winner and returns its pool to the house. It reads its work from the ledger, so a restart picks up rounds that ended while it was away. It finds winners in the last seven days of testnet events; an owner it cannot find can still redeem alone.

`EventFactory` lists one home-win question per Premier League fixture. Trading closes at the listed kickoff. A draw or away win means No. The house attests that the match finished, no earlier than 90 minutes after kickoff. This is a trust assumption. A missing attestation can force a void. The keeper reads the final score from [football-data.org](https://docs.football-data.org/general/v4/match.html), the Premier League's own match feed and [TheSportsDB](https://www.thesportsdb.com/documentation), matching the kickoff and both clubs in each. It proposes when football-data.org has the final score, or when the other two agree while it lags. It proposes nothing if any of them shows a different score, a changed kickoff or a postponed or abandoned match.

Anyone can propose Yes, No or Void with $10, and a different account can challenge with $10 during the next hour. Anyone can then finalize an unchallenged result. **Marcelo is the demo arbiter.** Only his account named at listing can decide a dispute. The proposer gets both deposits if upheld, otherwise the challenger does. At 24 hours after kickoff any unresolved market voids on the next resolution call, and deposits go back to their owners. Anyone can call `claim(market, owner)` to pay a deposit to its owner, separately from the Market’s payouts.

The `@delfos/indexer` package follows both factories, their Markets and their Resolvers on testnet into the Worker's `DATABASE_URL`. It starts at the oldest retained ledger and saves progress with each batch. If RPC has already discarded the next ledger it stops with `HistoryGap` instead of skipping trades.

The Worker serves read-only JSON under `/api/index/`. Successful responses include the first and last indexed ledgers. Share and USDC amounts are decimal strings in stroops, and round times are Unix seconds.

- `rounds`: the 12 most recent BTC rounds past cutoff.
- `football`: up to 50 Premier League markets with their latest chance of Yes, unresolved first.
- `chart/<market>`: YES probability in basis points at the seed and after each trade.
- `portfolio/<owner>`: settled shares, a live sell quote per held outcome and the payout after resolution.
- `history/<owner>`: the latest 50 owner events. Pass the returned `before` as `?before=...` for older ones.
- `receipt/<market>`: the listing, result and price fixings, or the football proposal and dispute evidence.

The `@delfos/relayer` package sponsors account creations, trades, withdrawals and treasury payments on testnet. It journals each envelope in Postgres before sending it, keeps one open per payer, recovers it after a crash and stops at a daily fee budget.

The Worker's `/api/sponsorship/` routes quote a trade, then submit it once its owner has signed. They reject cross-site, oversized, malformed and unsigned requests before touching Postgres or the network, slow down an address that keeps sending them, and hold verified trades in a short shared queue. Registration creates one passkey, sponsors the owner account and, once the ledger confirms it, pays it $10 in test money from the treasury. A retry resumes the same payment. Payments stop when the day’s 100 credits are paid, the treasury holds under $10 or funding is paused; the account stays valid meanwhile.

On a browser that remembers no account, one passkey confirmation finds it. Signing in never creates, funds or trades. A remembered browser reads Cash and positions without a prompt.

To trade, the Worker seals a quote, the browser checks it against the live Market, and one passkey assertion confirms those exact terms. The browser resends that signed trade until the ledger carries it, then shows the receipt. Once a round ends, the page shows its result and what the customer won, or got back if it was void. Results and payments need the keeper running.

In `/portfolio`, **Add cash** and **Withdraw** move test money through SDF's [test anchor](https://testanchor.stellar.org), $1 to $10 at a time. One passkey confirmation signs in to it (SEP-45), then its form opens in another tab (SEP-24). A withdrawal takes a second confirmation over the exact amount and memo, and `/api/sponsorship/withdrawal` sends it with its fee paid. The browser keeps the signed payment and resends it after a reload, so it never asks twice. A deposit counts only once the ledger shows it. No real bank is involved.

A production launch would require licenses in each country.

## Development

Use Bun 1.4.5 or newer and Node.js 22.12 or newer for the web tools. The contracts in `contracts/` also need [rustup](https://rustup.rs), which installs the pinned toolchain, and [Stellar CLI 30.0.1](https://github.com/stellar/stellar-cli/releases/tag/v30.0.1) to build and test. Local Postgres runs in [Docker](https://docs.docker.com/get-docker/); the relayer tests use it too.

```sh
bun run setup
bun run check
bun run dev
```

`bun run setup` installs dependencies, starts and migrates local Postgres, funds a testnet sponsor and treasury, and adds any missing keys to `apps/web/.dev.vars`. It keeps what is already there, so run it again whenever testnet resets. To use another database, set `DATABASE_URL` in that file and run `bun run db:migrate`. Local passkeys belong to `localhost`, so open the app there, not at `127.0.0.1`.

On `/`, choose **Try with test money**, then **Save a passkey**. Local development skips Turnstile. Reload the same tab to resume a pending creation or credit. The browser remembers the confirmed address in IndexedDB until you choose **This device**, then **Forget this device**. **Sign in with my passkey** brings the account back. To trade, the house must have listed the current round. `bun run sponsorship restock` buys the treasury another $100 in test money from the testnet exchange, for at most 80 test XLM a purchase and 600 a day.

`bun run dev` starts two jobs, each in its own pane: `@delfos/web` serves the app at `http://localhost:5173`, and `@delfos/indexer` copies new markets, trades and results from testnet into Postgres. Pick one with the arrow keys; Ctrl+C stops both. Add `--filter=@delfos/web`, or the other job's name, to run one alone.

The deployed keeper serves local work too. `bun run keep` runs one here with the same keys, so first run `modal app stop delfos-keeper`, which also pauses the live app's markets, and [deploy it again](#deployment) afterwards.

The keeper signs with two [Stellar CLI](https://developers.stellar.org/docs/tools/cli) keys. `delfos-testnet-house` must be the release's provider, with a USDC trustline and $500 in test money, because each round holds $250 of it until its pool is paid back. `delfos-testnet-deployer` pays the fees of captures, resolutions and payouts and needs only test XLM. `bun run restock:house` tops the house up to $500 outside its open pools, or to the amount you add, such as `bun run restock:house 800`. It buys $100 at a time with the house's own test XLM, for at most 80 test XLM a purchase and 800 a day, and prints a link to each one. It can run beside the keeper: it buys only between the opening windows of BTC rounds, so it can wait up to three minutes. If a match report collides with it, run it again.

The keeper prints one plain line per event. `SIGNED` names the key, the contract call, the test USDC it moves and the most its fee can be; `SENT` gives the fee charged, the fees since the keeper started and a link to the transaction. `MATCH` says what a match waits for and what each score source says. `FEEDS` lists feed problems, upgraded feeds and storage to renew with `bun run release:testnet --mode renew`.

### Deployment

The public app is the `delfos` Worker at [delfos.mavix.workers.dev](https://delfos.mavix.workers.dev). One Durable Object answers, as free Workers stop at 10 ms of CPU. The build also runs as `delfos-verify` for the Turnstile check. Production data is on Neon's `main` branch: migrate it first with `DATABASE_URL=<main> bun packages/relayer/scripts/migrate.ts`, then run `bun run build` and `bun run --cwd apps/web deploy`.

The keeper and the indexer run in one Modal container with the `delfos-keeper` secret. `modal deploy deploy/keeper/keeper.py --strategy recreate` replaces it. Only one keeper may sign for the house.

### Football on testnet

[`contracts/event-plan.json`](contracts/event-plan.json) holds the deployed addresses, salts and code hashes. To release again, use its deployer and the BTC release’s provider and Market hash. The event factory takes the reserved event Resolver address and hash, 100 basis points and Marcelo’s separate public account. The event Resolver takes the deployed event factory address. Maintain both instances, their code and the shared Market reference independently of BTC. Migrate the database before listing.

Put `FOOTBALL_DATA_TOKEN` in `contracts/.env`. Every five minutes the keeper lists the nearest match that kicks off within 48 hours, if football-data.org confirms the kickoff and the Premier League shows the same clubs and time. It stops at three unresolved matches. Each takes $250 plus $10 for its proposal, and the house keeps $500 for BTC rounds, counting the open one: `bun run restock:house 1280` covers three. `LIST_MATCHES=off bun run keep` lists none.

The keeper checks each listed match every minute, through finalization and payouts. It must run between 90 minutes and 23 hours after kickoff, or the match voids. It finds matches listed in the last seven days; for an older one, run the last command until it settles. To list a match by hand, use the first two from `contracts`.

```sh
bun run football fixtures 2026-12-26
bun run football list <match-id> <house-alias> <marcelo-public-account>
bun run football keep <match-id> <house-alias> <payer-alias>
```

The event Resolver exposes `receipt(market)`, `propose(market, proposer, result)`, `dispute(market, challenger)`, `arbitrate(market, result)` and `resolve(market)`. The proposer, challenger and arbiter each authorize their own call.

### Rehearsal

`bun run rehearse` runs a customer's whole path against testnet, through the same Worker routes the app calls: passkey, credit, sign-in from a clean browser, pauses, customers arriving together, storage renewal, and ten trades with a cancelled, a replayed and a refused one. It needs local Postgres, the internet and an open round. It makes its own sponsor, treasury and database, and drops that database at the end. It prints one JSON line per check: `passed`, `measured` for a figure with no limit to meet, or `open` for a check it could not make. It stops at the first failure.

Hosted registration needs two exclusive HTTPS hosts: `RELYING_PARTY_ID` for signing and `TURNSTILE_HOST`, outside its scope, for the widget. `bun run rehearse --host <signing hostname>` probes the first for anything that would share its passkeys.

Open `/preview` for sample screens, and **Styles** there for the component and token gallery.

| Command                | What it does                                                              |
| ---------------------- | ------------------------------------------------------------------------- |
| `bun run index:rounds` | Run the indexer alone                                                     |
| `bun run sponsorship`  | Show capacity; pause or resume sponsorship or funding; restock test money |
| `bun run build`        | Build the UI package, Worker and contract Wasm                            |
| `bun run test`         | Build, then run the package, contract and script tests                    |
| `bun run check`        | Format check, lint and typecheck                                          |
| `bun run format`       | Format with `oxfmt`                                                       |

Run the browser checks against a fresh build. Install the Chromium shell once.

```sh
bun run --cwd apps/web playwright install chromium --only-shell
bun run build
bun run e2e
```

## Docs

- [`GLOSSARY.md`](GLOSSARY.md): domain terms used in code.
- [`CODING_STANDARDS.md`](CODING_STANDARDS.md): code and testing conventions.
- [`docs/decisions/`](docs/decisions/): closed design decisions.
- [`docs/spikes/`](docs/spikes/): verified testnet facts.

## License

[Apache 2.0](LICENSE)
