use soroban_sdk::{contractevent, Address, BytesN, Env};

use crate::types::Config;

#[contractevent(sparse = false)]
pub struct Created {
    pub rules_hash: BytesN<32>,
    pub cutoff: u64,
    pub resolver: Option<Address>,
    pub usdc: Address,
}

pub(crate) fn created(env: &Env, config: Config) {
    Created {
        rules_hash: config.rules_hash,
        cutoff: config.cutoff,
        resolver: config.resolver,
        usdc: config.usdc,
    }
    .publish(env);
}
