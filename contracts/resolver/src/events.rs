use soroban_sdk::{contractevent, Address, Env};

use crate::closing::Reason;
use crate::fixing::Fixing;
use crate::market::Resolution;
use crate::opening::RoundTerms;

#[contractevent]
pub struct Fixed {
    #[topic]
    pub t: u64,
    pub fixing: Fixing,
}

pub(crate) fn fixed(env: &Env, fixing: Fixing) {
    Fixed {
        t: fixing.t,
        fixing,
    }
    .publish(env);
}

#[contractevent]
pub struct Bound {
    #[topic]
    pub market: Address,
    pub terms: RoundTerms,
}

pub(crate) fn bound(env: &Env, market: Address, terms: RoundTerms) {
    Bound { market, terms }.publish(env);
}

#[contractevent]
pub struct Finalized {
    #[topic]
    pub market: Address,
    pub start: u64,
    pub end: u64,
    pub result: Resolution,
    pub reason: Reason,
}

pub(crate) fn finalized(
    env: &Env,
    market: Address,
    terms: &RoundTerms,
    result: Resolution,
    reason: Reason,
) {
    Finalized {
        market,
        start: terms.start,
        end: terms.end,
        result,
        reason,
    }
    .publish(env);
}
