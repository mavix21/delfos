#![no_std]

mod config;
mod error;
pub mod feeds;
pub mod rules;
mod storage;

use soroban_sdk::{contract, contractimpl, Address, Env};

pub use config::Config;
pub use error::ResolverError;

#[contract]
pub struct Resolver;

#[contractimpl]
impl Resolver {
    pub fn __constructor(
        env: Env,
        factory: Address,
        provider: Address,
        length: u32,
    ) -> Result<(), ResolverError> {
        let config = config::admitted(&env, factory, provider, length)?;

        storage::set_config(&env, &config);
        storage::extend_instance(&env);

        Ok(())
    }

    pub fn config(env: Env) -> Result<Config, ResolverError> {
        storage::config(&env)
    }
}
