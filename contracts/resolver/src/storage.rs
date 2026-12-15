use soroban_sdk::{contracttype, Env};

use crate::config::Config;
use crate::error::ResolverError;

#[contracttype]
#[derive(Clone)]
pub(crate) enum DataKey {
    Config,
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

pub(crate) fn extend_instance(env: &Env) {
    let max_ttl = env.storage().max_ttl();

    env.storage().instance().extend_ttl(max_ttl / 2, max_ttl);
}
