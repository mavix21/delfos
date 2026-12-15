use soroban_sdk::{symbol_short, Address, BytesN, Env, String};

use crate::config::Config;
use crate::error::FactoryError;
use crate::listing::{self, Listing};

pub(crate) const MARKET_CODE_TAG: &str = "market_v1";

pub(crate) fn config(env: &Env) -> Result<Config, FactoryError> {
    env.storage()
        .instance()
        .get(&symbol_short!("config"))
        .ok_or(FactoryError::Invariant)
}

pub(crate) fn set_config(env: &Env, config: &Config) {
    env.storage()
        .instance()
        .set(&symbol_short!("config"), config);
}

pub(crate) fn market_code_tag(env: &Env) -> String {
    String::from_str(env, MARKET_CODE_TAG)
}

pub(crate) fn publish_market_code(env: &Env, market_hash: &BytesN<32>) {
    env.executable_refs()
        .set(&market_code_tag(env), market_hash);
}

pub(crate) fn market_at(env: &Env, start: u64) -> Option<Address> {
    let market = listing::deployment(env, start).deployed_address();
    is_listed(env, &market).then_some(market)
}

pub(crate) fn listing(env: &Env, market: &Address) -> Result<Listing, FactoryError> {
    let (start, amount): (u64, i128) = env
        .storage()
        .persistent()
        .get(market)
        .ok_or(FactoryError::NotListed)?;
    let cutoff = listing::round_end(start).ok_or(FactoryError::Invariant)?;
    Ok(Listing::new(env, &config(env)?, start, cutoff, amount))
}

pub(crate) fn is_listed(env: &Env, market: &Address) -> bool {
    env.storage().persistent().has(market)
}

pub(crate) fn record(env: &Env, market: &Address, listing: &Listing) {
    env.storage()
        .persistent()
        .set(market, &(listing.start, listing.amount));
}
