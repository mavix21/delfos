use soroban_sdk::{Address, Env};

use crate::error::MarketError;
use crate::types::{Config, DataKey, Position, State};

pub(crate) fn config(env: &Env) -> Result<Config, MarketError> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(MarketError::Invariant)
}

pub(crate) fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&DataKey::Config, config);
}

pub(crate) fn state(env: &Env) -> Result<State, MarketError> {
    env.storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(MarketError::Invariant)
}

pub(crate) fn set_state(env: &Env, state: &State) {
    env.storage().instance().set(&DataKey::State, state);
}

pub(crate) fn position(env: &Env, owner: &Address) -> Position {
    env.storage()
        .persistent()
        .get(&DataKey::Position(owner.clone()))
        .unwrap_or_default()
}

pub(crate) fn extend_instance(env: &Env) {
    let max_ttl = env.storage().max_ttl();

    env.storage().instance().extend_ttl(max_ttl / 2, max_ttl);
}
