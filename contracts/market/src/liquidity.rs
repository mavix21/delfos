use soroban_sdk::Env;

use crate::error::MarketError;
use crate::events::{self, PoolRedeemed};
use crate::math::{self, Shares, MAX_SUPPLY};
use crate::types::{Finality, Pool, Reserves};
use crate::{collateral, guards, storage};

pub(crate) fn seed(env: &Env, amount: i128) -> Result<(), MarketError> {
    let config = storage::config(env)?;

    config.provider.require_auth();

    let state = storage::state(env)?;

    guards::require_open(env, &config, &state)?;

    match storage::pool(env)? {
        Pool::Empty => {}
        Pool::Funded(_) => return Err(MarketError::AlreadySeeded),
        Pool::Paid => return Err(MarketError::Invariant),
    }

    let liquidity = guards::positive(amount)?;

    if liquidity >= MAX_SUPPLY {
        return Err(MarketError::SupplyLimit);
    }

    let (book, reserves) = math::issue(state.book(), Shares::default(), liquidity)?;
    let balance = collateral::require_backed(env, &config.usdc, state.backing, 0)?;

    if !math::covers_open_claims(book) {
        return Err(MarketError::Invariant);
    }

    collateral::collect(env, &config.usdc, &config.provider, amount, balance)?;

    storage::set_state(env, &state.with_book(book));
    storage::set_pool(
        env,
        &Pool::Funded(Reserves {
            yes: reserves.yes,
            no: reserves.no,
            fees: 0,
        }),
    );
    storage::extend_instance(env);
    events::seeded(env, config.provider, amount);

    Ok(())
}

pub(crate) fn redeem_pool(env: &Env) -> Result<i128, MarketError> {
    let config = storage::config(env)?;
    let state = storage::state(env)?;
    let Finality::Final(result) = state.finality else {
        return Err(MarketError::Unresolved);
    };
    let reserves = match storage::pool(env)? {
        Pool::Funded(reserves) => reserves,
        Pool::Empty => return Err(MarketError::Unseeded),
        Pool::Paid => return Err(MarketError::PoolPaid),
    };
    let within = |reserve: u128, supply: u128| (1..=supply).contains(&reserve);

    if !within(reserves.yes, state.yes) || !within(reserves.no, state.no) {
        return Err(MarketError::Invariant);
    }

    let (book, payout) = math::redeem(state.book(), reserves.into(), result.into())?;
    let balance = collateral::require_backed(env, &config.usdc, state.backing, reserves.fees)?;

    if !math::covers_final_claims(book, result.into()) {
        return Err(MarketError::Invariant);
    }

    let owed = payout
        .checked_add(reserves.fees)
        .ok_or(MarketError::Arithmetic)?;

    storage::set_state(env, &state.with_book(book));
    storage::set_pool(env, &Pool::Paid);

    let paid = collateral::pay(env, &config.usdc, &config.provider, owed, balance)?;

    storage::extend_instance(env);
    PoolRedeemed {
        provider: config.provider,
        yes: reserves.yes,
        no: reserves.no,
        result,
        payout,
        fees: reserves.fees,
        paid,
    }
    .publish(env);

    Ok(paid)
}
