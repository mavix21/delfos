use soroban_sdk::{symbol_short, Address, BytesN, Env};

use crate::config::Config;
use crate::error::ResolverError;
use crate::feeds::reflector::ReflectorPrice;
use crate::fixing::{ChainlinkCheck, Fixing, RedStoneCheck};
use crate::opening::RoundTerms;

pub(crate) fn config(env: &Env) -> Result<Config, ResolverError> {
    env.storage()
        .instance()
        .get(&symbol_short!("config"))
        .ok_or(ResolverError::Invariant)
}

pub(crate) fn set_config(env: &Env, config: &Config) {
    env.storage()
        .instance()
        .set(&symbol_short!("config"), config);
}

pub(crate) fn fixing(env: &Env, at: u64) -> Option<Fixing> {
    let (captured_at, ledger, price, redstone, chainlink): (
        u64,
        u32,
        i128,
        RedStoneCheck,
        ChainlinkCheck,
    ) = env.storage().persistent().get(&at)?;
    Some(Fixing {
        t: at,
        captured_at,
        ledger,
        primary: ReflectorPrice {
            price,
            timestamp: at,
        },
        redstone,
        chainlink,
    })
}

pub(crate) fn set_fixing(env: &Env, fixing: &Fixing) {
    env.storage().persistent().set(
        &fixing.t,
        &(
            fixing.captured_at,
            fixing.ledger,
            fixing.primary.price,
            fixing.redstone.clone(),
            fixing.chainlink.clone(),
        ),
    );
}

pub(crate) fn round(env: &Env, market: &Address) -> Option<RoundTerms> {
    let (start, end, rules_hash): (u64, u64, BytesN<32>) =
        env.storage().persistent().get(market)?;
    Some(RoundTerms {
        start,
        end,
        rules_hash,
    })
}

pub(crate) fn set_round(env: &Env, market: &Address, terms: &RoundTerms) {
    env.storage()
        .persistent()
        .set(market, &(terms.start, terms.end, terms.rules_hash.clone()));
}
