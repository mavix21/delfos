use soroban_sdk::{contractclient, contracttype, symbol_short, Address, Env, Symbol};

use crate::error::ResolverError;
use crate::rules::GRID;

use super::primary_reply;

pub const DECIMALS: u32 = 14;

const FEED: &str = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReflectorPrice {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "ReflectorClient")]
pub trait Reflector {
    fn base(env: Env) -> Asset;
    fn decimals(env: Env) -> u32;
    fn resolution(env: Env) -> u32;
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<ReflectorPrice>;
}

pub fn address(env: &Env) -> Address {
    Address::from_str(env, FEED)
}

pub fn read(env: &Env, at: u64) -> Result<ReflectorPrice, ResolverError> {
    let feed = ReflectorClient::new(env, &address(env));
    let base = primary_reply(feed.try_base())?;
    let decimals = primary_reply(feed.try_decimals())?;
    let resolution = primary_reply(feed.try_resolution())?;

    if base != Asset::Other(symbol_short!("USD"))
        || decimals != DECIMALS
        || u64::from(resolution) != GRID
    {
        return Err(ResolverError::PrimaryUnavailable);
    }

    primary_reply(feed.try_price(&Asset::Other(symbol_short!("BTC")), &at))?
        .ok_or(ResolverError::PrimaryUnavailable)
}
