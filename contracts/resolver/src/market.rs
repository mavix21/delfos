use soroban_sdk::{contractclient, contracttype, Address, BytesN, Env, Error};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MarketConfig {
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
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Finality {
    Open,
    Final(Resolution),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MarketState {
    pub yes: u128,
    pub no: u128,
    pub backing: u128,
    pub finality: Finality,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Reserves {
    pub yes: u128,
    pub no: u128,
    pub fees: u128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pool {
    Empty,
    Funded(Reserves),
    Paid,
}

#[contractclient(name = "MarketClient")]
pub trait Market {
    fn config(env: Env) -> Result<MarketConfig, Error>;
    fn state(env: Env) -> Result<MarketState, Error>;
    fn pool(env: Env) -> Result<Pool, Error>;
    fn resolve(env: Env, result: Resolution) -> Result<(), Error>;
}
