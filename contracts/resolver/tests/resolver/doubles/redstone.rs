use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, Env, Val, U256};

use super::{reply, Slot};

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: U256,
    pub package_timestamp: u64,
    pub write_timestamp: u64,
}

#[contract]
pub struct RedStoneDouble;

#[contractimpl]
impl RedStoneDouble {
    pub fn read_price_data(env: Env) -> Val {
        reply(&env, "read_price_data", || {
            env.storage()
                .instance()
                .get::<_, PriceData>(&Slot::Value(symbol_short!("data")))
                .expect("published data")
        })
    }

    pub fn decimals(env: Env) -> Val {
        reply(&env, "decimals", || {
            env.storage()
                .instance()
                .get::<_, u64>(&Slot::Value(symbol_short!("decimals")))
                .expect("published decimals")
        })
    }
}
