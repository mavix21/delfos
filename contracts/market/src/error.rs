use soroban_sdk::contracterror;

use crate::math::MathError;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum MarketError {
    InvalidConfig = 100,
    InvalidOwner = 101,
    Closed = 102,
    TooEarly = 103,
    AlreadyResolved = 104,
    Unresolved = 105,
    InvalidAmount = 106,
    SupplyLimit = 107,
    InsufficientPosition = 108,
    EmptyPosition = 109,
    Arithmetic = 110,
    Invariant = 111,
    Unseeded = 112,
    AlreadySeeded = 113,
    DustTrade = 114,
    ExpiredQuote = 115,
    InvalidExpiry = 116,
    Slippage = 117,
    PoolPaid = 118,
}

impl From<MathError> for MarketError {
    fn from(error: MathError) -> Self {
        match error {
            MathError::SupplyLimit => Self::SupplyLimit,
            MathError::InsufficientPosition => Self::InsufficientPosition,
            MathError::EmptyPosition => Self::EmptyPosition,
            MathError::Arithmetic => Self::Arithmetic,
            MathError::Invariant => Self::Invariant,
            MathError::DustTrade => Self::DustTrade,
        }
    }
}
