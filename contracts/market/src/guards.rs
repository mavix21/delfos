use soroban_sdk::{Address, Env};

use crate::collateral;
use crate::error::MarketError;
use crate::math::MAX_SUPPLY;
use crate::types::{Config, Finality, Pool, Reserves, State};

pub(crate) fn require_eligible_owner(env: &Env, owner: &Address) -> Result<(), MarketError> {
    if *owner == env.current_contract_address() || collateral::is_custody_address(env, owner) {
        return Err(MarketError::InvalidOwner);
    }

    Ok(())
}

pub(crate) fn require_open(env: &Env, config: &Config, state: &State) -> Result<(), MarketError> {
    if state.finality != Finality::Open || env.ledger().timestamp() >= config.cutoff {
        return Err(MarketError::Closed);
    }

    Ok(())
}

pub(crate) fn funded(pool: Pool) -> Result<Reserves, MarketError> {
    match pool {
        Pool::Funded(reserves) => Ok(reserves),
        Pool::Empty => Err(MarketError::Unseeded),
        Pool::Paid => Err(MarketError::Invariant),
    }
}

pub(crate) fn positive(amount: i128) -> Result<u128, MarketError> {
    if amount <= 0 {
        return Err(MarketError::InvalidAmount);
    }

    u128::try_from(amount).map_err(|_| MarketError::Arithmetic)
}

pub(crate) fn within_cap(size: u128) -> Result<u128, MarketError> {
    if size > MAX_SUPPLY {
        return Err(MarketError::SupplyLimit);
    }

    Ok(size)
}
