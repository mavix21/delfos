use soroban_sdk::contracterror;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum FactoryError {
    InvalidConfig = 300,
    AlreadyListed = 301,
    InvalidStart = 302,
    TooEarly = 303,
    WindowClosed = 304,
    ResolverMismatch = 305,
    NotListed = 306,
    Invariant = 307,
}
