use soroban_sdk::{contracttype, Address, Env};

use crate::config::Config;
use crate::error::ResolverError;
use crate::fixing::Fixing;
use crate::opening::RoundTerms;

#[contracttype]
#[derive(Clone)]
pub(crate) enum DataKey {
    Config,
    Fixing(u64),
    Round(Address),
}

pub(crate) fn config(env: &Env) -> Result<Config, ResolverError> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(ResolverError::Invariant)
}

pub(crate) fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&DataKey::Config, config);
}

pub(crate) fn fixing(env: &Env, at: u64) -> Option<Fixing> {
    env.storage().persistent().get(&DataKey::Fixing(at))
}

pub(crate) fn set_fixing(env: &Env, fixing: &Fixing) {
    let key = DataKey::Fixing(fixing.t);

    env.storage().persistent().set(&key, fixing);
    extend_persistent(env, &key);
}

pub(crate) fn extend_fixing(env: &Env, at: u64) {
    extend_persistent(env, &DataKey::Fixing(at));
}

pub(crate) fn round(env: &Env, market: &Address) -> Option<RoundTerms> {
    env.storage()
        .persistent()
        .get(&DataKey::Round(market.clone()))
}

pub(crate) fn extend_round(env: &Env, market: &Address) {
    extend_persistent(env, &DataKey::Round(market.clone()));
}

pub(crate) fn set_round(env: &Env, market: &Address, terms: &RoundTerms) {
    let key = DataKey::Round(market.clone());

    env.storage().persistent().set(&key, terms);
    extend_persistent(env, &key);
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
