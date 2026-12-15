use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, Env, Symbol, Val};

use super::{reply, Slot};

#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(soroban_sdk::Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct ReflectorRecord {
    pub price: i128,
    pub timestamp: u64,
}

fn value<T: soroban_sdk::TryFromVal<Env, Val>>(env: &Env, name: Symbol) -> T {
    env.storage()
        .instance()
        .get(&Slot::Value(name))
        .expect("published metadata")
}

#[contract]
pub struct ReflectorDouble;

#[contractimpl]
impl ReflectorDouble {
    pub fn base(env: Env) -> Val {
        reply(&env, "base", || value::<Asset>(&env, symbol_short!("base")))
    }

    pub fn decimals(env: Env) -> Val {
        reply(&env, "decimals", || {
            value::<u32>(&env, symbol_short!("decimals"))
        })
    }

    pub fn resolution(env: Env) -> Val {
        reply(&env, "resolution", || {
            value::<u32>(&env, symbol_short!("tick"))
        })
    }

    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Val {
        reply(&env, "price", || {
            let wanted = matches!(asset, Asset::Other(symbol) if symbol == symbol_short!("BTC"));

            env.storage()
                .instance()
                .get::<_, ReflectorRecord>(&Slot::Price(timestamp))
                .filter(|_| wanted)
        })
    }
}
