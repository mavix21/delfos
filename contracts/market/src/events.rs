use soroban_sdk::{contractevent, Address, BytesN, Env};

use crate::types::{Config, Resolution};

#[contractevent(sparse = false)]
pub struct Created {
    pub rules_hash: BytesN<32>,
    pub cutoff: u64,
    pub resolver: Option<Address>,
    pub usdc: Address,
}

#[contractevent]
pub struct Split {
    #[topic]
    pub owner: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Merge {
    #[topic]
    pub owner: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Resolved {
    pub result: Resolution,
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

pub(crate) fn split(env: &Env, owner: Address, amount: i128) {
    Split { owner, amount }.publish(env);
}

pub(crate) fn merge(env: &Env, owner: Address, amount: i128) {
    Merge { owner, amount }.publish(env);
}

pub(crate) fn resolved(env: &Env, result: Resolution) {
    Resolved { result }.publish(env);
}
