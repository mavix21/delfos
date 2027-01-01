<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg" />
    <img src="apps/web/public/logo.svg" alt="Delfos" height="48" />
  </picture>
</p>

<h3 align="center">Say what happens next. Check every result.</h3>

<p align="center">
  A prediction market for everyday people, built on Stellar and settled in USDC.<br />
  English &amp; Spanish · Running on testnet with test money
</p>

<p align="center">
  <a href="https://delfos.mavix.workers.dev"><img src="https://img.shields.io/badge/live_demo-try_it_with_test_money-FF592B?style=for-the-badge" alt="Try the live demo with test money" /></a>
  <a href="https://youtu.be/MKYep8JcS1E"><img src="https://img.shields.io/badge/watch-demo_video-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="Watch the demo video on YouTube" /></a>
  <a href="https://delfos.mavix.workers.dev/stellar"><img src="https://img.shields.io/badge/on_stellar-see_every_contract-11121B?style=for-the-badge&logo=stellar&logoColor=white" alt="See every contract on Stellar" /></a>
</p>

<p align="center">
  <img src="docs/assets/core-flow.gif" alt="Delfos in seven steps: a live Bitcoin round, a new account with $10 in test money, the exact price of a $2 buy, confirming it with a passkey, the settled receipt, a cash-out price, and a finished round with its opening and closing prices" width="720" />
</p>

## Try It with Test Money

1. Open [delfos.mavix.workers.dev](https://delfos.mavix.workers.dev) on your phone or computer. A new Bitcoin round starts every five minutes.
2. Choose **Try with test money**, then **Save a passkey**. Your account opens with $10 in test money.
3. Pick **Yes** or **No**, check the price and confirm with your passkey. The receipt links to your transaction on Stellar.
4. Cash out before the round ends, or wait for the result. Winners are paid automatically.

Then try a Premier League match in [Markets](https://delfos.mavix.workers.dev/markets), or **Add cash** and **Withdraw** in [Portfolio](https://delfos.mavix.workers.dev/portfolio).

## The Problem

Prediction markets are growing fast, and sports lead the way: monthly volume on the two largest platforms went from $26 billion in May 2026 to $53 billion in July, mostly because of sports ([Pew Research Center](https://www.pewresearch.org/short-reads/2026/09/23/prediction-markets-trading-volume-doubled-between-may-and-july-largely-driven-by-sports/)). For a football fan with a phone in Latin America, four things still stand in the way:

- **Getting in.** A wallet, a secret phrase and a token for fees come before the first prediction.
- **Getting a price.** An order book with nobody on the other side is empty, and a shared pot locks your money until the end.
- **Trusting the result.** Someone decides who won, and it is hard to check how.
- **Having a reason to come back.** A question that closes in months gives you nothing to do today.

## Our Solution

Delfos asks simple questions, such as "Will Bitcoin end higher?" or "Will Leeds United beat Everton?", and lets you answer with dollars. A passkey is your account. Each market always has a price, so you can buy or cash out at any time until it closes. Contracts on Stellar hold the money, record how each result was decided and pay the winners.

It is for football, sports, crypto and news fans who live on their phones, starting with Latin America and other emerging markets.

## Key Features

- **Your passkey is your account.** Create it with your fingerprint, face or device PIN. Delfos pays the network fees. Every buy and cash-out needs its own confirmation, for the exact amount on screen.
- **Live Bitcoin rounds.** Will Bitcoin be higher in five minutes? A new round follows the last, and its result appears in front of you.
- **Premier League matches.** One question per match: will the home team win? A draw counts as No, and trading stops at the listed kickoff.
- **Cash out early.** Sell back to the market at any time before it closes, at a price you see first.
- **Results you can check.** Every finished round shows its opening and closing prices and where they came from. Every match shows the reported result, how long it could be challenged and how it ended.
- **Money in and out.** Add cash and withdraw through Stellar's standard for banks and local payment partners (SEP-24). _On testnet this runs through Stellar's test anchor, $1 to $10 at a time, and no real bank is involved._
- **Plain words.** Dollars and Cash in English and Spanish, designed for a phone first.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/markets.png" alt="Markets screen listing the live Bitcoin round and a Premier League match, each with its chance of Yes and Yes and No buttons" width="240" />
      <br />
      <sub><strong>Bitcoin rounds and football</strong></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/match-result.png" alt="Timeline of a finished match: kickoff, No reported with a $10 deposit, one hour to challenge, final result No because nobody disagreed" width="240" />
      <br />
      <sub><strong>How a match was decided</strong></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/round-prices.png" alt="Price check of a finished Bitcoin round: Reflector set the price, and RedStone and Chainlink were too old to count" width="240" />
      <br />
      <sub><strong>How a round's price was checked</strong></sub>
    </td>
  </tr>
</table>

## How It Works

```mermaid
sequenceDiagram
    actor You
    participant App as Delfos app
    participant Relayer as Relayer<br/>(pays network fees)
    participant Market as Market contract
    participant Resolver as Resolver contract
    participant Keeper

    Keeper->>Market: Open the round with $250 from the house
    You->>App: Pick Yes or No and an amount
    App-->>You: Exact price and possible payout
    You->>App: Confirm with your passkey
    App->>Relayer: Signed trade
    Relayer->>Market: Submit it and pay the fee
    Market-->>App: Settled on the ledger, with a receipt
    opt Before the market closes
        You->>App: Cash out, with another passkey confirmation
        App->>Relayer: Signed trade
        Relayer->>Market: Submit it and pay the fee
    end
    Keeper->>Resolver: Ask for the result
    Resolver->>Market: Yes, No or void
    Keeper->>Market: Pay every winner
```

- **Every share is backed.** $1 of USDC becomes one Yes share and one No share. The winning share pays $1, or each pays $0.50 if the market is void. The [`Market`](contracts/market) contract always holds enough to pay everyone ([proof](docs/decisions/0003-complete-sets-and-solvency.md)).
- **There is always a price.** Each market has its own pool, a Fixed Product Market Maker that quotes every buy and cash-out. One Delfos house account funds the pools, carries their trading losses and receives their 1% fee.
- **Bitcoin results come from price feeds.** Reflector sets the opening and closing price. RedStone and Chainlink count only when they are fresh, and then either one stops the round from opening, or voids it at the end, if it differs by more than 1.5%. On testnet they are usually too old to count, so Reflector decides alone, and the round page says so.
- **Match results can be challenged.** The keeper compares public score sources and reports the result with a $10 deposit. Once the house confirms that the match ended, anyone can report first, or challenge with $10 during the next hour, by calling the contract; the app has no button for it yet. An unchallenged report stands. If nothing is decided within 24 hours of kickoff, the market is void.
- **Delfos cannot move your money.** The relayer, keeper and indexer submit, watch and display. Only your passkey can authorize a trade or a withdrawal from your account.

**What you still have to trust.** Reflector's price. The house account, which confirms that a match has finished before anyone can report it. And, for a challenged match, **Marcelo, who is the demo arbiter**: only the account named when the market opened can settle it. These rules live in the [`Resolver`](contracts/resolver) and [`EventResolver`](contracts/event-resolver) contracts, and the reasons are in [`docs/decisions`](docs/decisions/).

## On Stellar

Everything below can be checked on Stellar testnet. [Delfos on Stellar](https://delfos.mavix.workers.dev/stellar), linked at the foot of every page, lists the same contracts and your own account.

- [`MarketFactory`](contracts/factory): opens a `Market` for each Bitcoin round. Testnet ID: [`CB2RVHXSWI6OTAD3KJGCUHPLHNR2GIK5U26LNV6AX4FVHZERB4XV2FXW`](https://stellar.expert/explorer/testnet/contract/CB2RVHXSWI6OTAD3KJGCUHPLHNR2GIK5U26LNV6AX4FVHZERB4XV2FXW)
- [`Resolver`](contracts/resolver): decides Bitcoin rounds from price feeds. Testnet ID: [`CAEF7J4ZAOAU76R5BO2ABY73XPDUPWFMQ5ORO6C7RS3DEWZ4ZYBJDEW5`](https://stellar.expert/explorer/testnet/contract/CAEF7J4ZAOAU76R5BO2ABY73XPDUPWFMQ5ORO6C7RS3DEWZ4ZYBJDEW5)
- [`EventFactory`](contracts/event-factory): opens a `Market` for each match. Testnet ID: [`CDUXIVO3IQVCGTREHCNCUDM7SAV4HCHWWUWPJEP3BP4QAX4YIRTZFS4R`](https://stellar.expert/explorer/testnet/contract/CDUXIVO3IQVCGTREHCNCUDM7SAV4HCHWWUWPJEP3BP4QAX4YIRTZFS4R)
- [`EventResolver`](contracts/event-resolver): decides matches with bonds and challenges. Testnet ID: [`CDUTM5K5TZVPKRAGY3QS4DAZIAIKIHAZFZOA55PYFTWKWK2TP3JUIEIN`](https://stellar.expert/explorer/testnet/contract/CDUTM5K5TZVPKRAGY3QS4DAZIAIKIHAZFZOA55PYFTWKWK2TP3JUIEIN)

Every round and match has its own [`Market`](contracts/market), linked from its page. Delfos also calls [test USDC](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA), OpenZeppelin's [passkey verifier](https://stellar.expert/explorer/testnet/contract/CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F) and the [Reflector](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63), [RedStone](https://stellar.expert/explorer/testnet/contract/CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L) and [Chainlink](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) price feeds.

Example transactions:

- **A Bitcoin round** ([its page](https://delfos.mavix.workers.dev/rounds/CBYBLYZKNBDSQE6SWNTUZJU2ER7DW2KABPUUIF27H4OO677CUHAJLICB)): [opened](https://stellar.expert/explorer/testnet/tx/8d00fb83864ee893f50eb94d3b8b09718e1602fbab60e29f7f4e102ebe4ba3b9), [a passkey buy](https://stellar.expert/explorer/testnet/tx/ca31de1ec5cbc88a5daf832ebf16a4f0035597058cb8b29d5f0caa8f7dbf15af), [a cash-out](https://stellar.expert/explorer/testnet/tx/15d969dd135f762593e39a0d098be985bc20ae767a20492dab30ab38f19245b8), [result](https://stellar.expert/explorer/testnet/tx/57732a75c127d1f5ac5c1b0716f91ad6d92613be48913821bb341b5c7245e4b5), [payout](https://stellar.expert/explorer/testnet/tx/fe7830d50667b4255145728e2327eadd8587c5d3ec1d7c44d68be0aefccb922d)
- **A match** ([its page](https://delfos.mavix.workers.dev/markets/CDIGHKQBCS7FIOCSKLEVJXOCPFNASY5GVNGDLXJPRQSSVUUTTXETRLLI)): [opened](https://stellar.expert/explorer/testnet/tx/92eaaa19d531f90e4f79a5b04e981c14adbbe792d0c6ae4c6a2d7248a204f697), [a passkey buy](https://stellar.expert/explorer/testnet/tx/00d70e5a3404c9d730546061ae6b0e6e6346892acb7daedf7611adc5090c1dbe), [result](https://stellar.expert/explorer/testnet/tx/6ec590bb96f49a718210e58a9218575699a38a79d71993da9776f268fa1cc399)
- **Cash through SEP-24**: [deposit](https://stellar.expert/explorer/testnet/tx/f5781f2fac3d78b88887622957490d04421956608cd1c80a2dff5371346cc764), [withdrawal](https://stellar.expert/explorer/testnet/tx/77f68246589d96f012c54979725f44c5092f2c668668aaa5a546460c425a1c3b)

`stellar contract fetch --network testnet --id <ID> | shasum -a 256` prints a contract's code hash. It matches the one recorded in [`testnet-btc.json`](contracts/deployments/testnet-btc.json) or [`event-plan.json`](contracts/event-plan.json).

## Tech Stack

| Layer           | Technologies                                                          |
| --------------- | --------------------------------------------------------------------- |
| Contracts       | Rust, Soroban, USDC through its Stellar Asset Contract                |
| Accounts        | Passkeys (WebAuthn), OpenZeppelin smart accounts, Smart Account Kit   |
| Prices          | Reflector, RedStone, Chainlink                                        |
| Cash in and out | SEP-24 deposits and withdrawals, SEP-45 sign-in for contract accounts |
| App             | TanStack Start, React, Tailwind CSS, Paraglide (English and Spanish)  |
| Services        | Effect, Cloudflare Workers and Durable Objects, Neon Postgres, Modal  |
| Tooling         | Bun, Turborepo, Oxlint, Oxfmt, Vitest, Playwright, proptest           |

## Challenges and Accomplishments

- **Solvency by design.** Property tests run random sequences of buys, cash-outs and payouts against the contract, and it has to cover every possible result after each one.
- **Real passkey signatures on-chain.** Contract tests check trades against the real OpenZeppelin account and passkey verifier, which refuse a changed amount and a trade sent twice.
- **Results without an admin button.** A Bitcoin round cannot be decided by hand. A missing closing price, or a fresh feed that disagrees, voids the round and pays $0.50 a share.
- **One signature, one trade.** Once the relayer has a signed trade, a lost connection, a reload or a crash cannot charge it twice. The app shows a trade as settled only once it is on the ledger.
- **Rounds that run all day.** The keeper reads its work from the ledger, so after a restart it picks up the rounds that ended while it was away and pays their winners.

## What's Next

- [x] Live Bitcoin rounds and Premier League matches on testnet
- [x] Passkey accounts with network fees paid by Delfos
- [x] Early cash-out and automatic payouts
- [x] Adding cash and withdrawing through Stellar's test anchor
- [ ] Football results proven from their source, with no person in between
- [ ] Home win, draw and away win in one market
- [ ] News markets
- [ ] Dollars from other networks with Circle CCTP
- [ ] Licensed local payment partners, starting in Latin America
- [ ] Mainnet, with the licenses each country requires

## The Team

| Name             | Role                            | GitHub                                 |
| ---------------- | ------------------------------- | -------------------------------------- |
| Marcelo Vizcarra | Founder and Full-Stack Engineer | [@mavix21](https://github.com/mavix21) |

## How to run

You need Bun 1.4.5 or newer, Node.js 22.12 or newer and [Docker](https://docs.docker.com/get-docker/).

```sh
bun run setup
bun run dev
```

Open [localhost:5173](http://localhost:5173), not `127.0.0.1`: local passkeys belong to `localhost`. Choose **Try with test money**, then **Save a passkey**. Local development skips the human check, and the deployed keeper opens the rounds you trade in.

`bun run setup` installs dependencies, starts and migrates local Postgres, funds a testnet sponsor and treasury, and adds any missing keys to `apps/web/.dev.vars`. It keeps what is already there, so run it again whenever testnet resets. To build and test the contracts, also install [rustup](https://rustup.rs), which installs the pinned toolchain, and [Stellar CLI 30.0.1](https://github.com/stellar/stellar-cli/releases/tag/v30.0.1).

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

Open `/preview` for sample screens, and **Styles** there for the component and token gallery.

<details>
<summary><strong>Operating Delfos</strong></summary>

**Local data.** To use another database, set `DATABASE_URL` in `apps/web/.dev.vars` and run `bun run db:migrate`. `bun run sponsorship restock` buys the local treasury $100 in test money.

**Keeper.** It opens, resolves and pays out markets, signing with the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) keys `delfos-testnet-house` and `delfos-testnet-deployer`. Only one may sign for the house, so before `bun run keep` run `modal app stop delfos-keeper`, which also pauses the live app's markets. `bun run restock:house 1280` leaves the house enough for Bitcoin rounds and three matches. Each open market holds $250 of it until its pool is paid back. The keeper finds winners in the last seven days of events; an owner it misses can still redeem alone.

**Matches.** The keeper lists the nearest ones by itself, up to three unresolved, and reports a score only when football-data.org has it, or the Premier League feed and TheSportsDB agree, and no source contradicts it. It needs `FOOTBALL_DATA_TOKEN` in `contracts/.env`. It must run between 90 minutes and 23 hours after kickoff, or the match voids. `LIST_MATCHES=off bun run keep` lists none.

**Deploying.** Migrate production with `DATABASE_URL=<main> bun packages/relayer/scripts/migrate.ts`, then run `bun run build` and `bun run --cwd apps/web deploy`. `modal deploy deploy/keeper/keeper.py --strategy recreate` replaces the keeper and indexer. In `contracts`, `bun run release:testnet --mode renew --source <alias>` extends the Bitcoin contracts' storage, and `--mode create` deploys a new pair; run it without flags to see the ones it needs.

**Reading the index.** `/api/index/` serves `rounds`, `football`, `chart/<market>`, `portfolio/<owner>`, `history/<owner>` and `receipt/<market>` as JSON, with amounts in stroops.

**Rehearsing.** `bun run rehearse` runs a customer's whole path against testnet with its own accounts and database.

</details>

## Docs

- [`GLOSSARY.md`](GLOSSARY.md): domain terms used in code.
- [`CODING_STANDARDS.md`](CODING_STANDARDS.md): code and testing conventions.
- [`docs/decisions/`](docs/decisions/): closed design decisions.
- [`docs/spikes/`](docs/spikes/): verified testnet facts.

## License

[Apache 2.0](LICENSE)
