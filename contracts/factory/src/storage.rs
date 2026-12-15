use soroban_sdk::{symbol_short, Address, BytesN, Env, String};

use crate::config::Config;
use crate::error::FactoryError;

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

pub(crate) fn listing(env: &Env, market: &Address) -> Result<(u64, i128), FactoryError> {
    let packed: u128 = env
        .storage()
        .persistent()
        .get(market)
        .ok_or(FactoryError::NotListed)?;
    let start = (packed >> u64::BITS) as u64;
    let amount = i128::from(packed as u64);

    Ok((start, amount))
}

pub(crate) fn is_listed(env: &Env, market: &Address) -> bool {
    env.storage().persistent().has(market)
}

pub(crate) fn record(
    env: &Env,
    market: &Address,
    start: u64,
    amount: i128,
) -> Result<(), FactoryError> {
    let seed = u64::try_from(amount).map_err(|_| FactoryError::Invariant)?;
    let packed = (u128::from(start) << u64::BITS) | u128::from(seed);

    env.storage().persistent().set(market, &packed);
    Ok(())
}
