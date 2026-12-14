use soroban_sdk::contracterror;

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
}
