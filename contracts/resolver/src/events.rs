use soroban_sdk::{contractevent, Env};

use crate::fixing::Fixing;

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
