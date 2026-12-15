use soroban_sdk::contracterror;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ResolverError {
    InvalidConfig = 200,
    InvalidTime = 201,
    TooEarly = 202,
    WindowClosed = 203,
    MissingFixing = 204,
    PrimaryUnavailable = 205,
    CheckReadFailed = 206,
    DivergentOpening = 207,
    AlreadyBound = 208,
    MarketMismatch = 209,
    Unbound = 210,
    AlreadyFinal = 211,
    Invariant = 212,
}
