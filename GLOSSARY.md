# Delfos

Delfos's domain covers binary prediction markets backed by USDC on Stellar, how they trade and how they resolve.

## Language

**Market**: One yes/no question with fixed rules, a cutoff and a resolver. It holds the USDC that backs every outstanding outcome share.
_Avoid_: Bet, event, pool when referring to the whole market.

**Outcome**: One of a market's two possible answers, YES or NO. A share of the winning outcome pays $1.
_Avoid_: Side, option.

**Complete set**: One YES share plus one NO share. Splitting $1 of USDC creates a complete set; merging a complete set returns $1.

**Position**: The outcome shares a user holds in one market, kept as an internal balance of that market.
_Avoid_: Ticket, token (positions are not SEP-41 tokens in v1).

**Pool**: A market's Fixed Product Market Maker. It holds outcome shares, quotes buys and sells against them and keeps the product of its reserves from decreasing.
_Avoid_: Order book, AMM when referring to a market's pool specifically.

**Reserves**: The YES and NO shares the pool holds. Their ratio sets the pool's price, and fees are never part of them.

**Provider**: The house account, named when a market is created, that alone funds its pool. It carries the pool's trading losses, and the pool's final value and fees are paid to it.
_Avoid_: LP, liquidity provider shares (v1 issues no shares of a pool).

**Seed**: The single amount of USDC the provider puts into an open market's pool, turned into complete sets so both reserves start equal. The pool cannot trade before it, and it is never topped up or taken back early.

**Quote**: The pool's price for a given trade size, with a minimum output and an expiry.

**Fee**: The market's fixed cut, in basis points, of the USDC going into a buy or coming out of a sell. It is kept apart from the USDC backing the shares and paid only to the provider, after resolution.
_Avoid_: Commission; network fee, which is a different charge.

**Cash-out**: Selling a position back to the pool before resolution, at the quote for that size.
_Avoid_: Withdraw, which moves Cash off Delfos.

**Round**: A recurring price market, such as "Will BTC be higher in 5 minutes?", opened and closed on a fixed schedule.
_Avoid_: Sprint.

**Fixing**: A recorded price that a round resolves against: the opening fixing before trading starts and the closing fixing at the end.

**Cutoff**: The moment after which a market rejects every trade.

**Resolution**: The final outcome a resolver records for a market, or void.
_Avoid_: Settlement, which refers to a transaction reaching the ledger.

**Proposal**: An event-mode claim of a market's outcome, backed by a bond and open to dispute until its challenge window ends.

**Bond**: USDC locked by whoever proposes an event-mode resolution, at stake during the challenge window.

**Dispute**: A challenge to a proposal within its challenge window. The declared arbiter decides it.

**Arbiter**: The party named in a market's rules who decides a dispute.

**Finality**: Whether a market has its final Resolution yet: open, or final with that resolution. A market never returns to open.
_Avoid_: Settlement, status.

**Void**: A resolution in which neither outcome wins and each share pays its predefined part, ½ for a binary market.
_Avoid_: Cancel, refund.

**Redeem**: Exchanging shares for USDC after resolution.

**Session grant**: The limited permission a user's passkey gives a session key, letting it trade without a passkey prompt until it expires.
_Avoid_: Approval, allowance.

**Daily limit**: The most USDC a session grant can spend on trades in one day.

**Cash**: The single dollar balance a user sees: USDC in their account that no unsettled trade has spent.
_Avoid_: Balance, wallet, USDC in copy.
