use soroban_sdk::{contracttype, Address, BytesN};

use crate::math::{self, Book, Shares};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub rules_hash: BytesN<32>,
    pub cutoff: u64,
    pub resolver: Option<Address>,
    pub usdc: Address,
    pub provider: Address,
    pub fee_bps: u32,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Resolution {
    Yes,
    No,
    Void,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Finality {
    #[default]
    Open,
    Final(Resolution),
}

#[contracttype]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct State {
    pub yes: u128,
    pub no: u128,
    pub backing: u128,
    pub finality: Finality,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Position {
    pub yes: u128,
    pub no: u128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Yes,
    No,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BuyQuote {
    pub fee: u128,
    pub net: u128,
    pub shares_out: u128,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SellQuote {
    pub gross: u128,
    pub fee: u128,
    pub usdc_out: u128,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Reserves {
    pub yes: u128,
    pub no: u128,
    pub fees: u128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Pool {
    #[default]
    Empty,
    Funded(Reserves),
    Paid,
}

#[contracttype]
#[derive(Clone)]
pub(crate) enum DataKey {
    Config,
    State,
    Pool,
    Position(Address),
}

impl Pool {
    pub(crate) fn fees(&self) -> u128 {
        match self {
            Self::Funded(reserves) => reserves.fees,
            Self::Empty | Self::Paid => 0,
        }
    }
}

impl From<Reserves> for Shares {
    fn from(reserves: Reserves) -> Self {
        Self {
            yes: reserves.yes,
            no: reserves.no,
        }
    }
}

impl State {
    pub(crate) fn book(&self) -> Book {
        Book {
            supply: Shares {
                yes: self.yes,
                no: self.no,
            },
            backing: self.backing,
        }
    }

    pub(crate) fn with_book(self, book: Book) -> Self {
        Self {
            yes: book.supply.yes,
            no: book.supply.no,
            backing: book.backing,
            ..self
        }
    }
}

impl From<Position> for Shares {
    fn from(position: Position) -> Self {
        Self {
            yes: position.yes,
            no: position.no,
        }
    }
}

impl From<Shares> for Position {
    fn from(shares: Shares) -> Self {
        Self {
            yes: shares.yes,
            no: shares.no,
        }
    }
}

impl From<Resolution> for math::Resolution {
    fn from(resolution: Resolution) -> Self {
        match resolution {
            Resolution::Yes => Self::Yes,
            Resolution::No => Self::No,
            Resolution::Void => Self::Void,
        }
    }
}

impl From<Outcome> for math::Outcome {
    fn from(outcome: Outcome) -> Self {
        match outcome {
            Outcome::Yes => Self::Yes,
            Outcome::No => Self::No,
        }
    }
}
