use market::{Config, Finality, MarketError, Pool, Resolution, State};
use soroban_sdk::{contract, contractimpl, contracttype, panic_with_error, symbol_short, Env};

#[contracttype]
#[derive(Clone, Copy)]
pub enum StubBehavior {
    Record,
    Refuse,
    Ignore,
}

#[contract]
pub struct StubMarket;

#[contractimpl]
impl StubMarket {
    pub fn __constructor(env: Env, config: Config) {
        env.storage()
            .instance()
            .set(&symbol_short!("config"), &config);
    }

    pub fn behave(env: Env, behavior: StubBehavior) {
        env.storage()
            .instance()
            .set(&symbol_short!("behavior"), &behavior);
    }

    pub fn config(env: Env) -> Config {
        env.storage()
            .instance()
            .get(&symbol_short!("config"))
            .expect("constructed terms")
    }

    pub fn state(env: Env) -> State {
        env.storage()
            .instance()
            .get(&symbol_short!("state"))
            .unwrap_or_default()
    }

    pub fn pool(_env: Env) -> Pool {
        Pool::Empty
    }

    pub fn resolve(env: Env, result: Resolution) {
        match env.storage().instance().get(&symbol_short!("behavior")) {
            Some(StubBehavior::Refuse) => panic_with_error!(&env, MarketError::Invariant),
            Some(StubBehavior::Ignore) => {}
            _ => env.storage().instance().set(
                &symbol_short!("state"),
                &State {
                    finality: Finality::Final(result),
                    ..State::default()
                },
            ),
        }
    }
}
