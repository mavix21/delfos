use soroban_sdk::{Address, Env};

use crate::error::MarketError;
use crate::types::{Finality, Position};
use crate::{collateral, events, math, storage};

pub(crate) fn redeem(env: &Env, owner: Address) -> Result<i128, MarketError> {
    let config = storage::config(env)?;
    let state = storage::state(env)?;
    let Finality::Final(result) = state.finality else {
        return Err(MarketError::Unresolved);
    };
    let holding = storage::position(env, &owner);
    let (book, amount) = math::redeem(state.book(), holding.into(), result.into())?;
    let fees = storage::pool(env)?.fees();
    let balance = collateral::require_backed(env, &config.usdc, state.backing, fees)?;

    if !math::covers_final_claims(book, result.into()) {
        return Err(MarketError::Invariant);
    }

    storage::set_state(env, &state.with_book(book));
    storage::set_position(env, &owner, Position::default());

    let paid = collateral::pay(env, &config.usdc, &owner, amount, balance)?;

    storage::extend_instance(env);
    events::redeemed(env, owner, holding, result, paid);

    Ok(paid)
}
