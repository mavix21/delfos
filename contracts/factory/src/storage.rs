use soroban_sdk::{contracttype, Address, BytesN, Env, String};

use crate::config::Config;
use crate::error::FactoryError;
use crate::listing::Listing;

pub(crate) const MARKET_CODE_TAG: &str = "market_v1";

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Start(u64),
    Listed(Address),
}

pub(crate) fn config(env: &Env) -> Result<Config, FactoryError> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(FactoryError::Invariant)
}

pub(crate) fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&DataKey::Config, config);
}

pub(crate) fn market_code_tag(env: &Env) -> String {
    String::from_str(env, MARKET_CODE_TAG)
}

pub(crate) fn publish_market_code(env: &Env, market_hash: &BytesN<32>) {
    env.executable_refs()
        .set(&market_code_tag(env), market_hash);
    extend_market_code(env);
}

fn extend_market_code(env: &Env) {
    let max_ttl = env.storage().max_ttl();

    env.executable_refs()
        .extend_ttl(&market_code_tag(env), max_ttl / 2, max_ttl);
}

pub(crate) fn market_at(env: &Env, start: u64) -> Option<Address> {
    env.storage().persistent().get(&DataKey::Start(start))
}

pub(crate) fn listing(env: &Env, market: &Address) -> Option<Listing> {
    env.storage()
        .persistent()
        .get(&DataKey::Listed(market.clone()))
}

pub(crate) fn is_listed(env: &Env, market: &Address) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::Listed(market.clone()))
}

pub(crate) fn record(env: &Env, market: &Address, listing: &Listing) {
    let start = DataKey::Start(listing.start);
    let listed = DataKey::Listed(market.clone());

    env.storage().persistent().set(&start, market);
    env.storage().persistent().set(&listed, listing);
    extend_persistent(env, &start);
    extend_persistent(env, &listed);
    extend_market_code(env);
    extend_instance(env);
}

fn extend_persistent(env: &Env, key: &DataKey) {
    let max_ttl = env.storage().max_ttl();

    env.storage()
        .persistent()
        .extend_ttl(key, max_ttl / 2, max_ttl);
}

pub(crate) fn extend_instance(env: &Env) {
    let max_ttl = env.storage().max_ttl();

    env.storage().instance().extend_ttl(max_ttl / 2, max_ttl);
}
