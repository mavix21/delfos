use soroban_sdk::{contractevent, Address, Env};

use crate::fixing::Fixing;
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
