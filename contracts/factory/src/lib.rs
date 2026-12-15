#![no_std]

mod config;
mod error;
mod events;
mod listing;
mod storage;

use soroban_sdk::{contract, contractimpl, Address, BytesN, Env};

pub use config::Config;
pub use error::FactoryError;
pub use events::Listed;
pub use listing::Listing;

#[contract]
pub struct MarketFactory;

#[contractimpl]
impl MarketFactory {
    pub fn __constructor(
        env: Env,
        provider: Address,
        resolver: Address,
        resolver_hash: BytesN<32>,
        market_hash: BytesN<32>,
        fee_bps: u32,
    ) -> Result<(), FactoryError> {
        let config = config::admitted(
            &env,
            provider,
            resolver,
            resolver_hash,
            market_hash,
            fee_bps,
        )?;

        storage::set_config(&env, &config);
        storage::publish_market_code(&env, &config.market_hash);
        storage::extend_instance(&env);

        Ok(())
    }

    pub fn config(env: Env) -> Result<Config, FactoryError> {
        storage::config(&env)
    }

    pub fn list_round(env: Env, start: u64, amount: i128) -> Result<Address, FactoryError> {
        listing::list_round(&env, start, amount)
    }

    pub fn market_at(env: Env, start: u64) -> Option<Address> {
        storage::market_at(&env, start)
    }

    pub fn listing(env: Env, market: Address) -> Result<Listing, FactoryError> {
        storage::listing(&env, &market).ok_or(FactoryError::NotListed)
    }

    pub fn is_market(env: Env, market: Address) -> bool {
        storage::is_listed(&env, &market)
    }
}
