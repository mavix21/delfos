use soroban_sdk::{Address, Env};

use crate::error::MarketError;
use crate::{collateral, events, guards, math, storage};

pub(crate) fn split(env: &Env, owner: Address, amount: i128) -> Result<(), MarketError> {
    guards::require_eligible_owner(env, &owner)?;
    owner.require_auth();

    let config = storage::config(env)?;
    let state = storage::state(env)?;

    guards::require_open(env, &config, &state)?;

    let reserves = guards::funded(storage::pool(env)?)?;
    let sets = guards::positive(amount)?;
    let holding = storage::position(env, &owner).into();
    let (book, holding) = math::issue(state.book(), holding, sets)?;
    let balance = collateral::require_backed(env, &config.usdc, state.backing, reserves.fees)?;

    if !math::covers_open_claims(book) {
        return Err(MarketError::Invariant);
    }

    collateral::liabilities(book.backing, reserves.fees)?;
    collateral::collect(env, &config.usdc, &owner, amount, balance)?;

    storage::set_state(env, &state.with_book(book));
    storage::set_position(env, &owner, holding.into());
    storage::extend_instance(env);
    events::split(env, owner, amount);

    Ok(())
}

pub(crate) fn merge(env: &Env, owner: Address, amount: i128) -> Result<(), MarketError> {
    guards::require_eligible_owner(env, &owner)?;
    owner.require_auth();

    let config = storage::config(env)?;
    let state = storage::state(env)?;

    guards::require_open(env, &config, &state)?;

    let reserves = guards::funded(storage::pool(env)?)?;
    let sets = guards::positive(amount)?;
    let holding = storage::position(env, &owner).into();
    let (book, holding) = math::retire(state.book(), holding, sets)?;
    let balance = collateral::require_backed(env, &config.usdc, state.backing, reserves.fees)?;

    if !math::covers_open_claims(book) {
        return Err(MarketError::Invariant);
    }

    storage::set_state(env, &state.with_book(book));
    storage::set_position(env, &owner, holding.into());
    collateral::pay(env, &config.usdc, &owner, sets, balance)?;
    storage::extend_instance(env);
    events::merge(env, owner, amount);

    Ok(())
}
