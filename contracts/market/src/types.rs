use soroban_sdk::{contracttype, Address, BytesN};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub rules_hash: BytesN<32>,
    pub cutoff: u64,
    pub resolver: Option<Address>,
    pub usdc: Address,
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
#[derive(Clone)]
pub(crate) enum DataKey {
    Config,
    State,
    Position(Address),
}
