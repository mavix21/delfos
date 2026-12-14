use soroban_sdk::{contractevent, Address, BytesN, Env};

use crate::types::{Config, Outcome, Position, Resolution};

#[contractevent(sparse = false)]
pub struct Created {
    pub rules_hash: BytesN<32>,
    pub cutoff: u64,
    pub resolver: Option<Address>,
    pub usdc: Address,
    pub provider: Address,
    pub fee_bps: u32,
}

#[contractevent]
pub struct Seeded {
    #[topic]
    pub provider: Address,
    pub amount: i128,
}

#[contractevent]
pub struct PoolRedeemed {
    #[topic]
    pub provider: Address,
    pub yes: u128,
    pub no: u128,
    pub result: Resolution,
    pub payout: u128,
    pub fees: u128,
    pub paid: i128,
}

#[contractevent]
pub struct Bought {
    #[topic]
    pub owner: Address,
    pub outcome: Outcome,
    pub usdc_in: i128,
    pub fee: u128,
    pub net: u128,
    pub shares_out: u128,
    pub yes: u128,
    pub no: u128,
}

#[contractevent]
pub struct Sold {
    #[topic]
    pub owner: Address,
    pub outcome: Outcome,
    pub shares_in: i128,
    pub gross: u128,
    pub fee: u128,
    pub usdc_out: u128,
    pub yes: u128,
    pub no: u128,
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

#[contractevent]
pub struct Redeemed {
    #[topic]
    pub owner: Address,
    pub yes: u128,
    pub no: u128,
    pub result: Resolution,
    pub paid: i128,
}

pub(crate) fn created(env: &Env, config: Config) {
    Created {
        rules_hash: config.rules_hash,
        cutoff: config.cutoff,
        resolver: config.resolver,
        usdc: config.usdc,
        provider: config.provider,
        fee_bps: config.fee_bps,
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

pub(crate) fn redeemed(
    env: &Env,
    owner: Address,
    burned: Position,
    result: Resolution,
    paid: i128,
) {
    Redeemed {
        owner,
        yes: burned.yes,
        no: burned.no,
        result,
        paid,
    }
    .publish(env);
}

pub(crate) fn seeded(env: &Env, provider: Address, amount: i128) {
    Seeded { provider, amount }.publish(env);
}
