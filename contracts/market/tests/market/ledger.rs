use market::{MarketError, Outcome, Resolution, MAX_SUPPLY};

use crate::fixture::CUTOFF;
use crate::operation::{Deadline, Minimum, OWNERS};
use crate::world::{Failure, Order};

#[derive(Clone, Copy, Debug, Default)]
pub struct Account {
    pub cash: i128,
    pub yes: u128,
    pub no: u128,
}

impl Account {
    pub fn on(self, outcome: Outcome) -> u128 {
        match outcome {
            Outcome::Yes => self.yes,
            Outcome::No => self.no,
        }
    }

    pub fn set(&mut self, outcome: Outcome, amount: u128) {
        match outcome {
            Outcome::Yes => self.yes = amount,
            Outcome::No => self.no = amount,
        }
    }
}

#[derive(Debug)]
pub struct Ledger {
    pub fee_bps: u32,
    pub accounts: [Account; OWNERS],
    pub reserves: Account,
    pub liquidated: bool,
    pub backing: u128,
    pub fees: u128,
    pub custody: u128,
    pub donated: u128,
    pub result: Option<Resolution>,
    pub now: u64,
}

impl Ledger {
    pub fn holdings(&self) -> impl Iterator<Item = &Account> {
        self.accounts.iter().chain([&self.reserves])
    }

    pub fn supply(&self) -> (u128, u128) {
        self.holdings().fold((0, 0), |(yes, no), account| {
            (yes + account.yes, no + account.no)
        })
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Fill {
    pub output: u128,
    pub fee: u128,
    pub sets: u128,
    pub selected: u128,
    pub other: u128,
}

pub fn owed(account: Account, result: Resolution) -> u128 {
    match result {
        Resolution::Yes => account.yes,
        Resolution::No => account.no,
        Resolution::Void => (account.yes + account.no) / 2,
    }
}

pub fn opposite(outcome: Outcome) -> Outcome {
    match outcome {
        Outcome::Yes => Outcome::No,
        Outcome::No => Outcome::Yes,
    }
}

pub fn units(amount: u128) -> i128 {
    i128::try_from(amount).unwrap()
}

fn largest(limit: u128, feasible: impl Fn(u128) -> bool) -> u128 {
    let (mut low, mut high) = (0, limit);

    while high - low > 1 {
        let middle = low + (high - low) / 2;

        if feasible(middle) {
            low = middle;
        } else {
            high = middle;
        }
    }

    low
}

pub fn refusal(error: MarketError) -> Failure {
    Failure::Market(error)
}

impl Ledger {
    pub fn closed(&self) -> bool {
        self.result.is_some() || self.now >= CUTOFF
    }

    pub fn order(&self, outcome: Outcome, size: i128, deadline: Deadline) -> Order {
        let expires_at = match deadline {
            Deadline::Live => (self.now + 30).min(CUTOFF),
            Deadline::Now => self.now.min(CUTOFF),
            Deadline::BeyondCutoff => CUTOFF + 1,
        };

        Order {
            outcome,
            size,
            min_out: 1,
            expires_at,
        }
    }

    fn gate(&self, order: Order) -> Option<MarketError> {
        [
            (self.closed(), MarketError::Closed),
            (
                order.size <= 0 || order.min_out <= 0,
                MarketError::InvalidAmount,
            ),
            (order.expires_at > CUTOFF, MarketError::InvalidExpiry),
            (self.now >= order.expires_at, MarketError::ExpiredQuote),
            (order.size > units(MAX_SUPPLY), MarketError::SupplyLimit),
        ]
        .into_iter()
        .find_map(|(refused, error)| refused.then_some(error))
    }

    fn fee(&self, amount: u128) -> u128 {
        let scaled = amount * u128::from(self.fee_bps);

        scaled / 10_000 + u128::from(!scaled.is_multiple_of(10_000))
    }

    pub fn price_buy(&self, outcome: Outcome, size: u128) -> Result<Fill, MarketError> {
        let selected = self.reserves.on(outcome);
        let other = self.reserves.on(opposite(outcome));
        let fee = self.fee(size);
        let net = size - fee;

        if net == 0 {
            return Err(MarketError::DustTrade);
        }

        if net > MAX_SUPPLY - self.backing {
            return Err(MarketError::SupplyLimit);
        }

        let output = largest(selected + net, |shares| {
            (selected + net - shares) * (other + net) >= selected * other
        });

        Ok(Fill {
            output,
            fee,
            sets: net,
            selected: selected + net - output,
            other: other + net,
        })
    }

    pub fn price_sell(
        &self,
        owner: usize,
        outcome: Outcome,
        size: u128,
    ) -> Result<Fill, MarketError> {
        let selected = self.reserves.on(outcome);
        let other = self.reserves.on(opposite(outcome));

        if size > self.accounts[owner].on(outcome) {
            return Err(MarketError::InsufficientPosition);
        }

        let gross = largest((selected + size).min(other), |sets| {
            (selected + size - sets) * (other - sets) >= selected * other
        });
        let fee = self.fee(gross);

        if gross == fee {
            return Err(MarketError::DustTrade);
        }

        Ok(Fill {
            output: gross - fee,
            fee,
            sets: gross,
            selected: selected + size - gross,
            other: other - gross,
        })
    }

    pub fn settle(
        &self,
        order: Order,
        minimum: Minimum,
        price: impl Fn(u128) -> Result<Fill, MarketError>,
    ) -> (Order, Result<Fill, MarketError>) {
        let priced = u128::try_from(order.size)
            .ok()
            .filter(|size| (1..=MAX_SUPPLY).contains(size))
            .map(price);
        let output = match priced {
            Some(Ok(fill)) => units(fill.output),
            _ => 1,
        };
        let order = Order {
            min_out: match minimum {
                Minimum::Loose => 1,
                Minimum::Exact => output,
                Minimum::TooHigh => output + 1,
                Minimum::Unusable(min_out) => min_out,
            },
            ..order
        };
        let expected = match self.gate(order) {
            Some(error) => Err(error),
            None => priced
                .expect("an admitted size is priced")
                .and_then(|fill| {
                    if units(fill.output) < order.min_out {
                        Err(MarketError::Slippage)
                    } else {
                        Ok(fill)
                    }
                }),
        };

        (order, expected)
    }
}
