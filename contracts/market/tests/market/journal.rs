use market::{
    Bought, Finality, MarketError, Outcome, Pool, PoolRedeemed, Reserves, Resolution, Sold,
    MAX_SUPPLY,
};
use soroban_sdk::testutils::{Events as _, Ledger as _};

use crate::fixture::{testnet, CUTOFF, NOW};
use crate::ledger::{opposite, owed, refusal, units, Account, Fill, Ledger};
use crate::operation::{Deadline, Minimum, Operation, SellSize, OWNERS};
use crate::resolver::{TestResolver, TestResolverClient};
use crate::signing::Signer;
use crate::world::{Failure, World};

const PROVIDER: usize = OWNERS - 1;

pub struct Trace {
    world: World,
    resolver: soroban_sdk::Address,
    owners: [Signer; OWNERS],
    ledger: Ledger,
}

impl Trace {
    pub fn new(fee_bps: u32, liquidity: i128) -> Self {
        let env = testnet();
        let resolver = env.register(TestResolver, ());
        let world = World::seeded(env, Some(resolver.clone()), fee_bps, liquidity);
        let cap = i128::try_from(MAX_SUPPLY).unwrap();
        let cash = [3 * cap, 3 * cap, 100, 3 * cap];
        let owners = [
            world.funded(1, cash[0]),
            world.funded(2, cash[1]),
            world.funded(3, cash[2]),
            world.provider.clone(),
        ];

        world.mint(&owners[PROVIDER].address, cash[PROVIDER]);

        let seed = u128::try_from(liquidity).unwrap();
        let ledger = Ledger {
            fee_bps,
            accounts: cash.map(|cash| Account {
                cash,
                ..Account::default()
            }),
            reserves: Account {
                cash: 0,
                yes: seed,
                no: seed,
            },
            liquidated: false,
            backing: seed,
            fees: 0,
            custody: seed,
            donated: 0,
            result: None,
            now: NOW,
        };

        Self {
            world,
            resolver,
            owners,
            ledger,
        }
    }

    pub fn accrued_fees(&self) -> u128 {
        self.ledger.fees
    }

    pub fn claim_sums(&self) -> (u128, u128) {
        let owner = self.ledger.accounts[0];
        let pool = self.ledger.reserves;

        (owner.yes + owner.no, pool.yes + pool.no)
    }

    pub fn apply(&mut self, operation: Operation) {
        let succeeded = match operation {
            Operation::Buy {
                owner,
                outcome,
                size,
                minimum,
                deadline,
            } => self.buy(owner, outcome, size, minimum, deadline),
            Operation::Sell {
                owner,
                outcome,
                size,
                minimum,
                deadline,
            } => self.sell(owner, outcome, size, minimum, deadline),
            Operation::Reseed { amount } => self.reseed(amount),
            Operation::Split { owner, amount } => self.split(owner, amount),
            Operation::Merge { owner, amount } => self.merge(owner, amount),
            Operation::MergeAll { owner } => {
                let held = self.ledger.accounts[owner];

                self.merge(owner, units(held.yes.min(held.no)))
            }
            Operation::Donate { owner, amount } => self.donate(owner, amount),
            Operation::Redeem { owner } => {
                let paid = self.world.redeem(&self.owners[owner]);

                self.redeemed(owner, paid)
            }
            Operation::RedeemFor { owner } => {
                let paid = self.world.redeem_for(&self.owners[owner].address);

                self.redeemed(owner, paid)
            }
            Operation::RedeemPool => self.liquidate(),
            Operation::Resolve { result } => self.resolve(result),
            Operation::Advance { seconds } => self.wait(self.ledger.now + seconds),
            Operation::Wait { until } => self.wait(until),
        };

        if !succeeded {
            assert_eq!(self.market_events(), 0, "{operation:?}");
        }

        self.reconcile(operation);
    }

    fn market_events(&self) -> usize {
        self.world
            .env
            .events()
            .all()
            .filter_by_contract(&self.world.market)
            .events()
            .len()
    }

    fn assert_event(&self, event: &impl soroban_sdk::Event) {
        assert_eq!(
            self.world
                .env
                .events()
                .all()
                .filter_by_contract(&self.world.market),
            std::vec![event.to_xdr(&self.world.env, &self.world.market)]
        );
    }

    fn wait(&mut self, until: u64) -> bool {
        self.ledger.now = self.ledger.now.max(until);
        self.world.env.ledger().set_timestamp(self.ledger.now);

        false
    }

    fn fill_reserves(&mut self, outcome: Outcome, fill: Fill) {
        let product = self.ledger.reserves.yes * self.ledger.reserves.no;

        self.ledger.reserves.set(outcome, fill.selected);
        self.ledger.reserves.set(opposite(outcome), fill.other);
        self.ledger.fees += fill.fee;

        assert!(self.ledger.reserves.yes * self.ledger.reserves.no >= product);
    }

    fn buy(
        &mut self,
        owner: usize,
        outcome: Outcome,
        size: i128,
        minimum: Minimum,
        deadline: Deadline,
    ) -> bool {
        let order = self.ledger.order(outcome, size, deadline);
        let (order, expected) = self
            .ledger
            .settle(order, minimum, |size| self.ledger.price_buy(outcome, size));
        let cash = self.ledger.accounts[owner].cash;
        let expected = expected.map_err(refusal).and_then(|fill| {
            if order.size > cash {
                Err(Failure::Contract(10))
            } else {
                Ok(fill)
            }
        });
        let reply = self.world.buy(&self.owners[owner], order);

        assert_eq!(reply, expected.map(|fill| fill.output), "{order:?}");

        let Ok(fill) = expected else {
            return false;
        };

        self.fill_reserves(outcome, fill);
        self.assert_event(&Bought {
            owner: self.owners[owner].address.clone(),
            outcome,
            usdc_in: order.size,
            fee: fill.fee,
            net: fill.sets,
            shares_out: fill.output,
            yes: self.ledger.reserves.yes,
            no: self.ledger.reserves.no,
        });

        let account = &mut self.ledger.accounts[owner];

        account.cash -= order.size;
        account.set(outcome, account.on(outcome) + fill.output);
        self.ledger.backing += fill.sets;
        self.ledger.custody += u128::try_from(order.size).unwrap();

        true
    }

    fn sell(
        &mut self,
        owner: usize,
        outcome: Outcome,
        size: SellSize,
        minimum: Minimum,
        deadline: Deadline,
    ) -> bool {
        let (outcome, size) = match size {
            SellSize::Exact(size) => (outcome, size),
            SellSize::Held(permille) => {
                let account = self.ledger.accounts[owner];
                let outcome = if account.on(outcome) == 0 {
                    opposite(outcome)
                } else {
                    outcome
                };
                let part = account.on(outcome) * u128::from(permille) / 1_000;

                (outcome, units(part.max(1)))
            }
        };
        let order = self.ledger.order(outcome, size, deadline);
        let (order, expected) = self.ledger.settle(order, minimum, |size| {
            self.ledger.price_sell(owner, outcome, size)
        });
        let reply = self.world.sell(&self.owners[owner], order);

        assert_eq!(
            reply,
            expected.map(|fill| units(fill.output)).map_err(refusal),
            "{order:?}"
        );

        let Ok(fill) = expected else {
            return false;
        };

        self.fill_reserves(outcome, fill);
        self.assert_event(&Sold {
            owner: self.owners[owner].address.clone(),
            outcome,
            shares_in: order.size,
            gross: fill.sets,
            fee: fill.fee,
            usdc_out: fill.output,
            yes: self.ledger.reserves.yes,
            no: self.ledger.reserves.no,
        });

        let account = &mut self.ledger.accounts[owner];

        account.cash += units(fill.output);
        account.set(
            outcome,
            account.on(outcome) - u128::try_from(order.size).unwrap(),
        );
        self.ledger.backing -= fill.sets;
        self.ledger.custody -= fill.output;

        true
    }

    fn reseed(&mut self, amount: i128) -> bool {
        let expected = if self.ledger.closed() {
            MarketError::Closed
        } else {
            MarketError::AlreadySeeded
        };

        assert_eq!(self.world.seed(amount), Err(refusal(expected)));

        false
    }

    fn split(&mut self, owner: usize, amount: i128) -> bool {
        let reply = self.world.split(&self.owners[owner], amount);
        let sets = u128::try_from(amount).ok().filter(|sets| *sets > 0);
        let (yes, no) = self.ledger.supply();
        let largest = yes.max(no).max(self.ledger.backing);
        let refusals = [
            self.ledger.closed().then_some(MarketError::Closed),
            sets.is_none().then_some(MarketError::InvalidAmount),
            sets.is_some_and(|sets| sets > MAX_SUPPLY - largest)
                .then_some(MarketError::SupplyLimit),
        ];
        let debit = (sets.is_some() && amount > self.ledger.accounts[owner].cash)
            .then_some(Failure::Contract(10));
        let expected = refusals.into_iter().flatten().next().map(refusal).or(debit);

        assert_eq!(reply.err(), expected, "split {amount}");

        let Some(sets) = sets.filter(|_| expected.is_none()) else {
            return false;
        };

        assert_eq!(self.market_events(), 1);

        let account = &mut self.ledger.accounts[owner];

        account.cash -= amount;
        account.yes += sets;
        account.no += sets;
        self.ledger.backing += sets;
        self.ledger.custody += sets;

        true
    }

    fn merge(&mut self, owner: usize, amount: i128) -> bool {
        let reply = self.world.merge(&self.owners[owner], amount);
        let sets = u128::try_from(amount).ok().filter(|sets| *sets > 0);
        let account = self.ledger.accounts[owner];
        let expected = [
            self.ledger.closed().then_some(MarketError::Closed),
            sets.is_none().then_some(MarketError::InvalidAmount),
            sets.is_some_and(|sets| sets > account.yes.min(account.no))
                .then_some(MarketError::InsufficientPosition),
        ]
        .into_iter()
        .flatten()
        .next()
        .map(refusal);

        assert_eq!(reply.err(), expected, "merge {amount}");

        let Some(sets) = sets.filter(|_| expected.is_none()) else {
            return false;
        };

        assert_eq!(self.market_events(), 1);

        let account = &mut self.ledger.accounts[owner];

        account.cash += amount;
        account.yes -= sets;
        account.no -= sets;
        self.ledger.backing -= sets;
        self.ledger.custody -= sets;

        true
    }

    fn donate(&mut self, owner: usize, amount: i128) -> bool {
        if amount > self.ledger.accounts[owner].cash {
            return false;
        }

        self.world.donate(&self.owners[owner], amount);

        let donation = u128::try_from(amount).unwrap();

        self.ledger.accounts[owner].cash -= amount;
        self.ledger.donated += donation;
        self.ledger.custody += donation;

        false
    }

    fn redeemed(&mut self, owner: usize, reply: Result<i128, Failure>) -> bool {
        let account = self.ledger.accounts[owner];
        let due = self.ledger.result.map(|result| owed(account, result));
        let expected = match due {
            None => Err(refusal(MarketError::Unresolved)),
            Some(_) if account.yes == 0 && account.no == 0 => {
                Err(refusal(MarketError::EmptyPosition))
            }
            Some(due) => Ok(due),
        };

        assert_eq!(reply, expected.map(units), "redeem {owner}");

        let Ok(due) = expected else {
            return false;
        };

        assert_eq!(self.market_events(), 1);

        let account = &mut self.ledger.accounts[owner];

        account.cash += units(due);
        account.yes = 0;
        account.no = 0;
        self.ledger.backing -= due;
        self.ledger.custody -= due;

        true
    }

    fn liquidate(&mut self) -> bool {
        let reply = self.world.redeem_pool();
        let Some(result) = self.ledger.result else {
            assert_eq!(reply, Err(refusal(MarketError::Unresolved)));

            return false;
        };

        if self.ledger.liquidated {
            assert_eq!(reply, Err(refusal(MarketError::PoolPaid)));

            return false;
        }

        let reserves = self.ledger.reserves;
        let payout = owed(reserves, result);
        let fees = self.ledger.fees;

        assert_eq!(reply, Ok(units(payout + fees)));
        self.assert_event(&PoolRedeemed {
            provider: self.owners[PROVIDER].address.clone(),
            yes: reserves.yes,
            no: reserves.no,
            result,
            payout,
            fees,
            paid: units(payout + fees),
        });

        self.ledger.accounts[PROVIDER].cash += units(payout + fees);
        self.ledger.reserves = Account::default();
        self.ledger.liquidated = true;
        self.ledger.backing -= payout;
        self.ledger.custody -= payout + fees;
        self.ledger.fees = 0;

        true
    }

    fn resolve(&mut self, result: Resolution) -> bool {
        let client = TestResolverClient::new(&self.world.env, &self.resolver);
        let reply = client.try_record(&self.world.market, &result);
        let refusals = [
            self.ledger
                .result
                .is_some()
                .then_some(MarketError::AlreadyResolved),
            (self.ledger.now < CUTOFF).then_some(MarketError::TooEarly),
        ]
        .map(|error| error.map(|error| soroban_sdk::Error::from_contract_error(error as u32)));

        match reply {
            Ok(Ok(())) => {
                assert_eq!(refusals, [None; 2]);
                assert_eq!(self.market_events(), 1);

                self.ledger.result = Some(result);

                true
            }
            Err(Ok(error)) => {
                assert!(refusals.contains(&Some(error)));

                false
            }
            other => panic!("unexpected resolution reply {other:?}"),
        }
    }

    fn reconcile(&self, operation: Operation) {
        let client = self.world.client();
        let state = client.state();
        let ledger = &self.ledger;
        let (yes, no) = ledger.supply();
        let pool = if ledger.liquidated {
            Pool::Paid
        } else {
            Pool::Funded(Reserves {
                yes: ledger.reserves.yes,
                no: ledger.reserves.no,
                fees: ledger.fees,
            })
        };

        for (owner, account) in self.owners.iter().zip(ledger.accounts) {
            let position = client.position(&owner.address);

            assert_eq!(
                (position.yes, position.no),
                (account.yes, account.no),
                "{operation:?}"
            );
            assert_eq!(
                self.world.balance(&owner.address),
                account.cash,
                "{operation:?}"
            );
        }

        assert_eq!(client.pool(), pool, "{operation:?}");
        assert_eq!(
            (state.yes, state.no, state.backing),
            (yes, no, ledger.backing),
            "{operation:?}"
        );
        assert_eq!(
            self.world.balance(&self.world.market),
            units(ledger.custody),
            "{operation:?}"
        );
        assert_eq!(
            ledger.custody,
            ledger.backing + ledger.fees + ledger.donated,
            "{operation:?}"
        );
        assert_eq!(
            state.finality,
            ledger.result.map_or(Finality::Open, Finality::Final),
            "{operation:?}"
        );

        match ledger.result {
            None => assert_eq!((yes, no), (ledger.backing, ledger.backing), "{operation:?}"),
            Some(result) => {
                let liability: u128 = ledger.holdings().map(|held| owed(*held, result)).sum();

                assert!(liability <= ledger.backing, "{operation:?}");
            }
        }
    }
}
