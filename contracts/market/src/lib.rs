#![no_std]

mod collateral;
mod error;
mod events;
mod guards;
mod liquidity;
pub mod math;
mod redemption;
mod resolution;
mod sets;
mod storage;
mod trading;
mod types;

use soroban_sdk::{contract, contractimpl, Address, BytesN, Env, Executable};

pub use error::MarketError;
pub use events::{Bought, Created, Merge, PoolRedeemed, Redeemed, Resolved, Seeded, Sold, Split};
pub use math::{MAX_FEE_BPS, MAX_SUPPLY};
pub use types::{
    BuyQuote, Config, Finality, Outcome, Pool, Position, Reserves, Resolution, SellQuote, State,
};

#[contract]
pub struct Market;

#[contractimpl]
impl Market {
    pub fn __constructor(
        env: Env,
        rules_hash: BytesN<32>,
        cutoff: u64,
        resolver: Option<Address>,
        provider: Address,
        fee_bps: u32,
    ) -> Result<(), MarketError> {
        let usdc = collateral::pinned_usdc(&env)?;
        let resolver_is_usable = resolver.as_ref().is_none_or(|resolver| {
            *resolver != env.current_contract_address()
                && matches!(resolver.executable(), Some(Executable::Wasm(_)))
        });

        if cutoff <= env.ledger().timestamp()
            || rules_hash.to_array() == [0; 32]
            || !resolver_is_usable
            || guards::require_eligible_owner(&env, &provider).is_err()
            || fee_bps > math::MAX_FEE_BPS
        {
            return Err(MarketError::InvalidConfig);
        }

        let config = Config {
            rules_hash,
            cutoff,
            resolver,
            usdc,
            provider,
            fee_bps,
        };

        storage::set_config(&env, &config);
        storage::set_state(&env, &State::default());
        storage::set_pool(&env, &Pool::Empty);
        storage::extend_instance(&env);
        events::created(&env, config);

        Ok(())
    }

    pub fn seed(env: Env, amount: i128) -> Result<(), MarketError> {
        liquidity::seed(&env, amount)
    }

    pub fn redeem_pool(env: Env) -> Result<i128, MarketError> {
        liquidity::redeem_pool(&env)
    }

    pub fn quote_buy(env: Env, outcome: Outcome, usdc_in: i128) -> Result<BuyQuote, MarketError> {
        trading::quote_buy(&env, outcome, usdc_in)
    }

    pub fn quote_sell(
        env: Env,
        outcome: Outcome,
        shares_in: i128,
    ) -> Result<SellQuote, MarketError> {
        trading::quote_sell(&env, outcome, shares_in)
    }

    pub fn buy(
        env: Env,
        owner: Address,
        outcome: Outcome,
        usdc_in: i128,
        min_out: i128,
        expires_at: u64,
    ) -> Result<u128, MarketError> {
        trading::buy(&env, owner, outcome, usdc_in, min_out, expires_at)
    }

    pub fn sell(
        env: Env,
        owner: Address,
        outcome: Outcome,
        shares_in: i128,
        min_out: i128,
        expires_at: u64,
    ) -> Result<i128, MarketError> {
        trading::sell(&env, owner, outcome, shares_in, min_out, expires_at)
    }

    pub fn split(env: Env, owner: Address, amount: i128) -> Result<(), MarketError> {
        sets::split(&env, owner, amount)
    }

    pub fn merge(env: Env, owner: Address, amount: i128) -> Result<(), MarketError> {
        sets::merge(&env, owner, amount)
    }

    pub fn resolve(env: Env, result: Resolution) -> Result<(), MarketError> {
        resolution::resolve(&env, result)
    }

    pub fn redeem(env: Env, owner: Address) -> Result<i128, MarketError> {
        guards::require_eligible_owner(&env, &owner)?;
        owner.require_auth();
        redemption::redeem(&env, owner)
    }

    pub fn redeem_for(env: Env, owner: Address) -> Result<i128, MarketError> {
        guards::require_eligible_owner(&env, &owner)?;
        redemption::redeem(&env, owner)
    }

    pub fn config(env: Env) -> Result<Config, MarketError> {
        storage::config(&env)
    }

    pub fn state(env: Env) -> Result<State, MarketError> {
        storage::state(&env)
    }

    pub fn pool(env: Env) -> Result<Pool, MarketError> {
        storage::pool(&env)
    }

    pub fn position(env: Env, owner: Address) -> Position {
        storage::position(&env, &owner)
    }
}
