# Delfos

Delfos is a peer-to-peer prediction market for everyday people, built on Stellar and settled in USDC. You add money in your local currency and confirm each buy and cash-out with your passkey. Every result can be checked on Stellar.

## Who it is for

Football, sports, crypto and news fans who live on their phones, starting with Latin America and other emerging markets. Their options today:

- Sportsbooks take the other side of every bet and limit the people who win.
- Kalshi serves only the United States and requires KYC.
- Polymarket is built for crypto users and is blocked in several countries.

## Approach

| Problem         | Delfos                                                                                                                                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crypto friction | Use local currency through SEP-24 anchors. See dollars and confirm each trade with a passkey. Delfos covers network fees. Once the browser remembers your account, checking Cash needs no prompt.          |
| Cold start      | Each market runs a Fixed Product Market Maker over complete sets backed 1:1 by USDC: instant prices, early cash-out and provable solvency.                                                                 |
| Weak oracles    | On-chain resolution anyone can audit. Price rounds use Reflector with RedStone and Chainlink as sanity checks, staleness and divergence guards and automatic void. Events use bonded optimistic proposals. |
| Dead feeds      | Live 5-minute BTC rounds that resolve in front of you, plus football matches.                                                                                                                              |
| Consumer UX     | Mobile-first interface in English and Spanish, with plain words instead of crypto jargon.                                                                                                                  |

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

The TanStack Start app in `apps/web` opens on the live BTC round at `/`. `/markets` lists what is open to trade: the BTC round and Premier League matches before kickoff. Each match page shows the question, prices, the trade form and how the result is decided. `/results` lists finished markets, and `/rounds/<market>` shows how a round ended and how its price was checked. `/portfolio` shows Cash, positions, cash-out quotes and settled activity. Only `/preview` uses sample data. The shared `@delfos/ui` package provides UI SDK components, fonts and the Tailwind v4 theme.

The `Market` contract in `contracts/market` holds complete sets, the FPMM pool with its single house seed, resolution and redemption. The `Resolver` contract in `contracts/resolver` resolves BTC price rounds from Reflector, checked by RedStone and Chainlink ([0017](docs/decisions/0017-price-round-resolution.md)). The BTC `MarketFactory` in `contracts/factory` creates, binds, seeds and registers each round's Market in one call, and `bun run list:round` in `contracts` signs a listing for the house only after checking the release and the transaction ([0018](docs/decisions/0018-one-factory-per-market-mode.md)). The keeper keeps the rounds running: it captures every fixing a round needs, lists each round while the feeds match the release, resolves it after its end, pays every winner and returns its pool to the house. It reads its work from the ledger, so a restart picks up rounds that ended while it was away, newest first. It finds winners in the last seven days of testnet events; an owner it cannot find can still redeem alone. `bun run release:testnet` in `contracts` deploys the BTC Factory and Resolver as a pair, checks them against the live feeds and renews their shared storage lifetimes. The BTC Factory and Resolver are deployed on testnet and recorded in [`contracts/deployments/testnet-btc.json`](contracts/deployments/testnet-btc.json).

The separate event factory lists one home-win question per Premier League fixture. Trading closes at the listed kickoff. A draw or away win means No. The house attests that the match finished, no earlier than 90 minutes after kickoff. This is a trust assumption. A missing attestation can force a void. The keeper reads the final score from [football-data.org](https://docs.football-data.org/general/v4/match.html), the Premier League's own match feed and [TheSportsDB](https://www.thesportsdb.com/documentation), matching the kickoff and both clubs in each. It proposes when football-data.org has the final score, or when the other two agree on it while football-data.org lags. Different scores, a changed kickoff or a postponed or abandoned match in any of them get no proposal from the keeper.

Anyone can propose Yes, No or Void with $10, and a different account can challenge with $10 during the next hour. Anyone can then finalize an unchallenged result. **Marcelo is the demo arbiter.** Only his account named at listing can decide a dispute. The proposer gets both deposits if upheld, otherwise the challenger does. At 24 hours after kickoff any unresolved market voids on the next resolution call. Deposits then go back to their owners. Anyone can call `claim(market, owner)` to pay a deposit to its owner, separately from the Market’s payouts.

The `@delfos/indexer` package follows both factories, their Markets and their Resolvers on testnet. `bun run dev` runs it on the same `DATABASE_URL` as the Worker. It starts at the oldest retained ledger and saves progress with each batch. A restart resumes there, and it waits out a silent testnet or Postgres. If RPC has already discarded the next ledger it stops with `HistoryGap` instead of skipping trades.

The Worker serves read-only JSON under `/api/index/`. Successful responses include the first and last indexed ledgers. Share and USDC amounts are decimal strings in stroops. Round times are Unix seconds. Feed readings retain their original units.

- `GET rounds` returns the 12 most recent BTC rounds past cutoff, including those still awaiting a result.
- `GET football` returns up to 50 Premier League markets with their latest chance of Yes, unresolved matches first.
- `GET chart/<market>` returns YES probability in basis points at the seed and after each trade.
- `GET portfolio/<owner>` returns settled shares, a live sell quote per held outcome when available and the payout after resolution.
- `GET history/<owner>` returns the latest 50 owner events. Pass the returned `before` as `?before=...` for older entries.
- `GET receipt/<market>` returns the listing, result and price fixings or football proposal and dispute evidence. A market past cutoff stays pending until finalization.

The `@delfos/relayer` package sponsors account creations, trades, withdrawals and treasury payments on testnet. It journals each envelope in Postgres before sending it, keeps one open per payer and recovers it after a crash, and stops at a daily fee budget.

The Worker's `/api/sponsorship/` routes quote a trade, then submit it once its owner has signed. They reject cross-site, oversized, malformed and unsigned requests before touching Postgres or the network, slow down an address that keeps sending them, and hold verified trades in a short shared queue. Registration creates one passkey and sponsors the owner account. After checking the confirmed deployment and live owner rule, the Worker admits the account for quotes, queues one funding job and pays it $10 in test money from the treasury. The job keeps one request, so a retry resumes the same payment. Later registrations also pay jobs whose customer left. Payments stop when the day’s 100 credits are paid, the treasury holds under $10 or funding is paused, and the account stays valid meanwhile. Treasury payments have no public route.

On a browser that remembers no account, one passkey confirmation finds the original account. The Worker checks it against a single-use challenge, the confirmed registration and the live owner rule. Signing in only restores the view: it never creates, funds or trades. A remembered browser reads Cash and its position in the open round from the ledger, and any unsettled trade from the Worker, without a prompt.

On `/`, a customer buys or cashes out in the open BTC round. The Worker seals a quote, the browser checks it against the live Market, and each trade takes its own confirmation and one passkey assertion over those exact terms. The browser resends that one signed trade until the ledger carries it, then shows the receipt. If the price lapses or the sponsor is busy, the order stays for a new decision. Once the round ends, the page shows its result, and a customer who held a position sees what they won, or got back if the round was void, and when it reaches their Cash. Between rounds, a countdown and their last result replace the trade form until the next one opens. Both the result and the payment need the keeper running.

In `/portfolio`, **Add cash** and **Withdraw** move test money through SDF's [test anchor](https://testanchor.stellar.org), $1 to $10 at a time. One passkey confirmation signs in to it (SEP-45), then its form opens in another tab (SEP-24). A withdrawal takes a second confirmation over the exact amount and memo, and `/api/sponsorship/withdrawal` sends it with its fee paid. The browser keeps the signed payment and resends it after a reload, so it never asks twice. A deposit counts only once the ledger shows it. No real bank is involved.

Everything is designed to run on Stellar testnet with test USDC first. A production launch would require licenses in each country.

## Development

Use Bun 1.4.5 or newer and Node.js 22.12 or newer for the web tools. The contracts in `contracts/` also need [rustup](https://rustup.rs), which installs the pinned toolchain, and [Stellar CLI 30.0.1](https://github.com/stellar/stellar-cli/releases/tag/v30.0.1) to build and test. Local Postgres runs in [Docker](https://docs.docker.com/get-docker/); the relayer tests use it too.

```sh
bun run setup
bun run check
bun run dev
```

`bun run setup` installs dependencies, starts and migrates local Postgres, funds a testnet sponsor and treasury, and adds any missing keys to `apps/web/.dev.vars`. It keeps what is already there, so run it again whenever testnet resets. To use another database, set `DATABASE_URL` in that file and run `bun run db:migrate`. Local passkeys belong to `localhost`, so open the app there, not at `127.0.0.1`.

On `/`, choose **Try with test money**, then **Save a passkey**. Local development skips Turnstile. Reload the same tab to resume a pending creation or credit. The browser remembers the confirmed address in IndexedDB until you choose **This device**, then **Forget this device**. **Sign in with my passkey** brings the account back. To trade, the house must have listed the current round. `bun run sponsorship restock` buys the treasury another $100 in test money from the testnet exchange, for at most 80 test XLM a purchase and 600 a day.

`bun run dev` starts two jobs, each in its own pane. Pick one with the arrow keys, and stop them all with Ctrl+C. If one fails, the other keeps running.

| Job               | What it does                                                      |
| ----------------- | ----------------------------------------------------------------- |
| `@delfos/web`     | Serves the app at `http://localhost:5173`                         |
| `@delfos/indexer` | Copies new markets, trades and results from testnet into Postgres |

Add `--filter=@delfos/web`, or the other job's name, to run one alone.

The keeper opens and settles BTC rounds, lists and settles matches, pays winners and returns pools. The deployed one serves local work too. `bun run keep` runs one here with the same keys, so first run `modal app stop delfos-keeper`, which also pauses the live app's markets, and [deploy it again](#deployment) afterwards.

The keeper signs with two [Stellar CLI](https://developers.stellar.org/docs/tools/cli) keys. `delfos-testnet-house` must be the release's provider, with a USDC trustline and $500 in test money, because each round holds $250 of it until its pool is paid back. `delfos-testnet-deployer` pays the fees of captures, resolutions and payouts and needs only test XLM. `bun run restock:house` tops the house up to $500 outside its open pools, or to the amount you add, such as `bun run restock:house 800`. It buys $100 at a time with the house's own test XLM, for at most 80 test XLM a purchase and 800 a day, and prints a link to each one. It can run beside the keeper: it buys only between the opening windows of BTC rounds, so it can wait up to three minutes. If a match report collides with it, run it again. Without both keys the keeper says so and stops.

The keeper prints one plain line per event. `SIGNED` names the key, the contract call, the test USDC it moves and the most its fee can be; `SENT` gives the fee charged, the fees since the keeper started and a link to the transaction. `MATCH` says what a match waits for and what each score source says. `FEEDS` lists feed problems, upgraded feeds and storage to renew with `bun run release:testnet --mode renew`.

### Deployment

The public app is the `delfos` Worker at [delfos.mavix.workers.dev](https://delfos.mavix.workers.dev). One Durable Object answers, as free Workers stop at 10 ms of CPU. The build also runs as `delfos-verify` for the Turnstile check. Production data is on Neon's `main` branch: migrate it first with `DATABASE_URL=<main> bun packages/relayer/scripts/migrate.ts`, then run `bun run build` and `bun run --cwd apps/web deploy`.

The keeper and the indexer run in one Modal container with the `delfos-keeper` secret. `modal deploy deploy/keeper/keeper.py --strategy recreate` replaces it. Only one keeper may sign for the house.

### Football on testnet

[`contracts/event-plan.json`](contracts/event-plan.json) contains the planned addresses, salts and code hashes. For release, use its deployer and the BTC release’s provider and Market hash. The event factory takes the reserved event Resolver address and hash, 100 basis points and Marcelo’s separate public account. The event Resolver takes the deployed event factory address. Maintain both instances, their code and the shared Market reference independently of BTC. Migrate the database before listing.

Put `FOOTBALL_DATA_TOKEN` in `contracts/.env`. Every five minutes the keeper lists the nearest match that kicks off within 48 hours, if football-data.org confirms the kickoff and the Premier League shows the same clubs and time. It stops at three unresolved matches. Each takes $250 plus $10 for its proposal, and the house keeps $500 for BTC rounds, counting the open one: `bun run restock:house 1280` covers three. `LIST_MATCHES=off bun run keep` lists none.

The keeper checks each listed match every minute, through finalization and payouts. It must run between 90 minutes and 23 hours after kickoff, or the match voids. It finds matches listed in the last seven days; for an older one, run the last command until it settles. To list a match by hand, use the first two from `contracts`.

```sh
bun run football fixtures 2026-12-26
bun run football list <match-id> <house-alias> <marcelo-public-account>
bun run football keep <match-id> <house-alias> <payer-alias>
```

The event Resolver exposes `receipt(market)`, `propose(market, proposer, result)`, `dispute(market, challenger)`, `arbitrate(market, result)` and `resolve(market)`. The proposer, challenger and arbiter each authorize their own call. Open a match from Markets for its question, prices and each step of the decision.

### Rehearsal

`bun run rehearse` runs a customer's whole path against testnet, through the same Worker routes the app calls: one passkey, one credit, a read without a prompt, a sign-in from a clean browser, both pauses, customers arriving together, shared storage renewal, and ten trades with a cancelled, a replayed and a refused one. It needs local Postgres and the internet, and nothing from `apps/web/.dev.vars`: it makes its own sponsor, treasury and database, and drops that database at the end. Trades need an open round, which the deployed keeper lists. It prints one JSON line per check with its receipts and charges: `passed`, `measured` for a figure with no limit to meet, or `open` for a check it could not make. It stops at the first failure.

Hosted registration needs two exclusive HTTPS hosts: `RELYING_PARTY_ID` for signing and `TURNSTILE_HOST`, outside its scope, for the widget. `bun run rehearse --host <signing hostname>` probes the first for anything that would share its passkeys.

Open `/preview` for sample screens, and **Styles** there for the component and token gallery.

| Command                 | What it does                                                              |
| ----------------------- | ------------------------------------------------------------------------- |
| `bun run setup`         | Prepare this machine; safe to run again                                   |
| `bun run db:migrate`    | Apply pending migrations to `DATABASE_URL`                                |
| `bun run index:rounds`  | Run the indexer alone                                                     |
| `bun run sponsorship`   | Show capacity; pause or resume sponsorship or funding; restock test money |
| `bun run restock:house` | Buy test USDC for the house until it holds $500                           |
| `bun run rehearse`      | Rehearse accounts, credits and trades on testnet with throwaway keys      |
| `bun run dev`           | Start the app and the indexer                                             |
| `bun run keep`          | Run a keeper here, with the deployed one stopped                          |
| `bun run build`         | Build the UI package, Worker and contract Wasm                            |
| `bun run test`          | Build, then run the package, contract and script tests                    |
| `bun run check`         | Format check, lint and typecheck                                          |
| `bun run format`        | Format with `oxfmt`                                                       |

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
