#![no_std]

mod closing;
mod config;
mod error;
mod events;
pub mod feeds;
mod fixing;
pub mod market;
mod opening;
pub mod rules;
mod storage;

use soroban_sdk::{contract, contractimpl, Address, Env};

use crate::market::Resolution;

pub use closing::Reason;
pub use config::Config;
pub use error::ResolverError;
pub use events::{Bound, Finalized, Fixed};
pub use fixing::{ChainlinkCheck, Fixing, RedStoneCheck, Verdict};
pub use opening::RoundTerms;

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

    pub fn fix(env: Env, t: u64) -> Result<Fixing, ResolverError> {
        fixing::fix(&env, t)
    }

    pub fn fixing(env: Env, t: u64) -> Result<Fixing, ResolverError> {
        storage::fixing(&env, t).ok_or(ResolverError::MissingFixing)
    }

    pub fn bind(env: Env, market: Address, start: u64) -> Result<(), ResolverError> {
        opening::bind(&env, market, start)
    }

    pub fn round(env: Env, market: Address) -> Result<RoundTerms, ResolverError> {
        storage::round(&env, &market).ok_or(ResolverError::Unbound)
    }

    pub fn resolve(env: Env, market: Address) -> Result<Resolution, ResolverError> {
        closing::resolve(&env, market)
    }
}
