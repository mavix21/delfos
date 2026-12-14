use market::{Finality, MarketError, Pool, Reserves, Resolution, MAX_SUPPLY};

use crate::fixture::{testnet, CUTOFF, NOW};
use crate::resolver::{TestResolver, TestResolverClient};
use crate::signing::Signer;
use crate::world::{Failure, World, LIQUIDITY};

pub const OWNERS: usize = 3;

#[derive(Clone, Copy, Debug)]
pub enum Operation {
    Split { owner: usize, amount: i128 },
    Merge { owner: usize, amount: i128 },
    MergeAll { owner: usize },
    Donate { owner: usize, amount: i128 },
    Redeem { owner: usize },
    RedeemFor { owner: usize },
    Resolve { result: Resolution },
    Wait { until: u64 },
}

#[derive(Clone, Copy, Debug, Default)]
struct Account {
    cash: i128,
    yes: u128,
    no: u128,
}

#[derive(Debug, Default)]
struct Ledger {
    accounts: [Account; OWNERS],
    reserves: Account,
    seeded: u128,
    deposited: u128,
    merged: u128,
    redeemed: u128,
    donated: u128,
    result: Option<Resolution>,
    now: u64,
}

impl Ledger {
    fn holdings(&self) -> impl Iterator<Item = &Account> {
        self.accounts.iter().chain([&self.reserves])
    }

    fn supply(&self) -> (u128, u128) {
        self.holdings().fold((0, 0), |(yes, no), account| {
            (yes + account.yes, no + account.no)
        })
    }

    fn backing(&self) -> u128 {
        self.seeded + self.deposited - self.merged - self.redeemed
    }

    fn liability(&self, result: Resolution) -> u128 {
        self.holdings().map(|account| owed(*account, result)).sum()
    }
}

fn owed(account: Account, result: Resolution) -> u128 {
    match result {
        Resolution::Yes => account.yes,
        Resolution::No => account.no,
        Resolution::Void => (account.yes + account.no) / 2,
    }
}

pub struct Trace {
    world: World,
    resolver: soroban_sdk::Address,
    owners: [Signer; OWNERS],
    ledger: Ledger,
}

impl Trace {
    pub fn new() -> Self {
        let env = testnet();
        let resolver = env.register(TestResolver, ());
        let world = World::in_env(env, Some(resolver.clone()));
        let cap = i128::try_from(MAX_SUPPLY).unwrap();
        let cash = [3 * cap, 3 * cap, 100];
        let owners = [1_u8, 2, 3]
            .into_iter()
            .zip(cash)
            .map(|(seed, amount)| world.funded(seed, amount))
            .collect::<std::vec::Vec<_>>()
            .try_into()
            .ok()
            .unwrap();
        let seed = u128::try_from(LIQUIDITY).unwrap();
        let ledger = Ledger {
            accounts: cash.map(|cash| Account {
                cash,
                ..Account::default()
            }),
            reserves: Account {
                cash: 0,
                yes: seed,
                no: seed,
            },
            seeded: seed,
            now: NOW,
            ..Ledger::default()
        };

        Self {
            world,
            resolver,
            owners,
            ledger,
        }
    }

    pub fn apply(&mut self, operation: Operation) {
        match operation {
            Operation::Split { owner, amount } => self.split(owner, amount),
            Operation::Merge { owner, amount } => self.merge(owner, amount),
            Operation::MergeAll { owner } => {
                let held = self.ledger.accounts[owner].yes;

                self.merge(owner, i128::try_from(held).unwrap());
            }
            Operation::Donate { owner, amount } => self.donate(owner, amount),
            Operation::Redeem { owner } => {
                let paid = self.world.redeem(&self.owners[owner]);

                self.redeemed(owner, paid);
            }
            Operation::RedeemFor { owner } => {
                let address = &self.owners[owner].address;
                let paid = self.world.redeem_for(address);

                self.redeemed(owner, paid);
            }
            Operation::Resolve { result } => self.resolve(result),
            Operation::Wait { until } => {
                self.ledger.now = self.ledger.now.max(until);
                soroban_sdk::testutils::Ledger::set_timestamp(
                    &self.world.env.ledger(),
                    self.ledger.now,
                );
            }
        }

        self.reconcile(operation);
    }

    fn closed(&self) -> bool {
        self.ledger.result.is_some() || self.ledger.now >= CUTOFF
    }

    fn split(&mut self, owner: usize, amount: i128) {
        let outcome = self.world.split(&self.owners[owner], amount);
        let sets = u128::try_from(amount).ok().filter(|sets| *sets > 0);
        let (yes, no) = self.ledger.supply();
        let largest = yes.max(no).max(self.ledger.backing());
        let refusals = [
            self.closed().then_some(MarketError::Closed),
            sets.is_none().then_some(MarketError::InvalidAmount),
            sets.is_some_and(|sets| sets > MAX_SUPPLY - largest)
                .then_some(MarketError::SupplyLimit),
        ]
        .map(|error| error.map(Failure::Market));
        let debit = (sets.is_some() && amount > self.ledger.accounts[owner].cash)
            .then_some(Failure::Contract(10));

        if let Some(sets) = accepted(outcome, &refusals, debit, sets) {
            let account = &mut self.ledger.accounts[owner];

            account.cash -= amount;
            account.yes += sets;
            account.no += sets;
            self.ledger.deposited += sets;
        }
    }

    fn merge(&mut self, owner: usize, amount: i128) {
        let outcome = self.world.merge(&self.owners[owner], amount);
        let sets = u128::try_from(amount).ok().filter(|sets| *sets > 0);
        let account = self.ledger.accounts[owner];
        let refusals = [
            self.closed().then_some(MarketError::Closed),
            sets.is_none().then_some(MarketError::InvalidAmount),
            sets.is_some_and(|sets| sets > account.yes.min(account.no))
                .then_some(MarketError::InsufficientPosition),
        ]
        .map(|error| error.map(Failure::Market));

        if let Some(sets) = accepted(outcome, &refusals, None, sets) {
            let account = &mut self.ledger.accounts[owner];

            account.cash += amount;
            account.yes -= sets;
            account.no -= sets;
            self.ledger.merged += sets;
        }
    }

    fn donate(&mut self, owner: usize, amount: i128) {
        if amount > self.ledger.accounts[owner].cash {
            return;
        }

        self.world.donate(&self.owners[owner], amount);
        self.ledger.accounts[owner].cash -= amount;
        self.ledger.donated += u128::try_from(amount).unwrap();
    }

    fn redeemed(&mut self, owner: usize, outcome: Result<i128, Failure>) {
        let account = self.ledger.accounts[owner];
        let refusals = [
            self.ledger
                .result
                .is_none()
                .then_some(MarketError::Unresolved),
            (account.yes == 0 && account.no == 0).then_some(MarketError::EmptyPosition),
            None,
        ]
        .map(|error| error.map(Failure::Market));

        match outcome {
            Ok(paid) => {
                assert_eq!(refusals, [None; 3]);

                let due = owed(account, self.ledger.result.unwrap());

                assert_eq!(u128::try_from(paid), Ok(due));

                let account = &mut self.ledger.accounts[owner];

                account.cash += paid;
                account.yes = 0;
                account.no = 0;
                self.ledger.redeemed += due;
            }
            Err(failure) => assert!(refusals.contains(&Some(failure))),
        }
    }

    fn resolve(&mut self, result: Resolution) {
        let client = TestResolverClient::new(&self.world.env, &self.resolver);
        let outcome = client.try_record(&self.world.market, &result);
        let refusals = [
            self.ledger
                .result
                .is_some()
                .then_some(MarketError::AlreadyResolved),
            (self.ledger.now < CUTOFF).then_some(MarketError::TooEarly),
        ]
        .map(|error| error.map(|error| soroban_sdk::Error::from_contract_error(error as u32)));

        match outcome {
            Ok(Ok(())) => {
                assert_eq!(refusals, [None; 2]);

                self.ledger.result = Some(result);
            }
            Err(Ok(error)) => assert!(refusals.contains(&Some(error))),
            other => panic!("unexpected resolution outcome {other:?}"),
        }
    }

    fn reconcile(&self, operation: Operation) {
        let client = self.world.client();
        let state = client.state();
        let (yes, no) = self.ledger.supply();
        let backing = self.ledger.backing();
        let custody = self.world.balance(&self.world.market);

        for (owner, account) in self.owners.iter().zip(self.ledger.accounts) {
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

        assert_eq!(
            (state.yes, state.no, state.backing),
            (yes, no, backing),
            "{operation:?}"
        );
        assert_eq!(
            u128::try_from(custody),
            Ok(backing + self.ledger.donated),
            "{operation:?}"
        );
        assert_eq!(
            client.pool(),
            Pool::Funded(Reserves {
                yes: self.ledger.reserves.yes,
                no: self.ledger.reserves.no,
                fees: 0,
            }),
            "{operation:?}"
        );
        assert_eq!(
            state.finality,
            self.ledger.result.map_or(Finality::Open, Finality::Final),
            "{operation:?}"
        );

        match self.ledger.result {
            None => {
                for result in [Resolution::Yes, Resolution::No, Resolution::Void] {
                    assert!(
                        self.ledger.liability(result) <= backing,
                        "{operation:?} {result:?}"
                    );
                }
            }
            Some(result) => {
                let net_deposits = self.ledger.seeded + self.ledger.deposited - self.ledger.merged;

                assert!(
                    self.ledger.redeemed + self.ledger.liability(result) <= net_deposits,
                    "{operation:?}"
                );
                assert!(self.ledger.liability(result) <= backing, "{operation:?}");
            }
        }
    }
}

fn accepted(
    outcome: Result<(), Failure>,
    refusals: &[Option<Failure>],
    debit: Option<Failure>,
    sets: Option<u128>,
) -> Option<u128> {
    let allowed: std::vec::Vec<Failure> =
        refusals.iter().copied().chain([debit]).flatten().collect();

    match outcome {
        Ok(()) => {
            assert_eq!(allowed, std::vec![]);

            sets
        }
        Err(failure) => {
            assert!(allowed.contains(&failure), "{failure:?} not in {allowed:?}");

            None
        }
    }
}
