use soroban_sdk::{Address, Env};

use crate::error::MarketError;
use crate::events::{Bought, Sold};
use crate::math::{Book, Shares};
use crate::types::{BuyQuote, Config, Outcome, Pool, Reserves, SellQuote, State};
use crate::{collateral, guards, math, storage};

const QUOTE_SECONDS: u64 = 30;

struct Limits {
    size: u128,
    min_out: u128,
}

impl Limits {
    fn require_output(&self, output: u128) -> Result<(), MarketError> {
        if output < self.min_out {
            return Err(MarketError::Slippage);
        }

        Ok(())
    }
}

struct OpenPool {
    config: Config,
    state: State,
    reserves: Reserves,
}

impl OpenPool {
    fn load(env: &Env) -> Result<Self, MarketError> {
        let config = storage::config(env)?;
        let state = storage::state(env)?;

        guards::require_open(env, &config, &state)?;

        let reserves = guards::funded(storage::pool(env)?)?;

        Ok(Self {
            config,
            state,
            reserves,
        })
    }

    fn price_buy(&self, outcome: Outcome, usdc_in: u128) -> Result<math::Buy, MarketError> {
        Ok(math::buy(
            self.state.book(),
            self.reserves.into(),
            outcome.into(),
            usdc_in,
            self.config.fee_bps,
        )?)
    }

    fn price_sell(&self, outcome: Outcome, shares_in: u128) -> Result<math::Sell, MarketError> {
        Ok(math::sell(
            self.state.book(),
            self.reserves.into(),
            outcome.into(),
            shares_in,
            self.config.fee_bps,
        )?)
    }

    fn admit(
        &self,
        env: &Env,
        input: i128,
        min_out: i128,
        expires_at: u64,
    ) -> Result<Limits, MarketError> {
        let size = guards::positive(input)?;
        let min_out = guards::positive(min_out)?;

        if expires_at > self.config.cutoff {
            return Err(MarketError::InvalidExpiry);
        }

        if env.ledger().timestamp() >= expires_at {
            return Err(MarketError::ExpiredQuote);
        }

        Ok(Limits {
            size: guards::within_cap(size)?,
            min_out,
        })
    }

    fn accrued(&self, fee: u128) -> Result<u128, MarketError> {
        self.reserves
            .fees
            .checked_add(fee)
            .ok_or(MarketError::Arithmetic)
    }

    fn require_backed(&self, env: &Env) -> Result<i128, MarketError> {
        collateral::require_backed(
            env,
            &self.config.usdc,
            self.state.backing,
            self.reserves.fees,
        )
    }

    fn record(&self, env: &Env, book: Book, reserves: Shares, fees: u128) {
        storage::set_state(env, &self.state.clone().with_book(book));
        storage::set_pool(
            env,
            &Pool::Funded(Reserves {
                yes: reserves.yes,
                no: reserves.no,
                fees,
            }),
        );
    }

    fn quote_expiry(&self, env: &Env) -> u64 {
        env.ledger()
            .timestamp()
            .saturating_add(QUOTE_SECONDS)
            .min(self.config.cutoff)
    }
}

pub(crate) fn quote_buy(
    env: &Env,
    outcome: Outcome,
    usdc_in: i128,
) -> Result<BuyQuote, MarketError> {
    let pool = OpenPool::load(env)?;
    let usdc_in = guards::within_cap(guards::positive(usdc_in)?)?;
    let trade = pool.price_buy(outcome, usdc_in)?;

    Ok(BuyQuote {
        fee: trade.fee,
        net: trade.net,
        shares_out: trade.shares_out,
        expires_at: pool.quote_expiry(env),
    })
}

pub(crate) fn quote_sell(
    env: &Env,
    outcome: Outcome,
    shares_in: i128,
) -> Result<SellQuote, MarketError> {
    let pool = OpenPool::load(env)?;
    let shares_in = guards::within_cap(guards::positive(shares_in)?)?;
    let trade = pool.price_sell(outcome, shares_in)?;

    Ok(SellQuote {
        gross: trade.gross,
        fee: trade.fee,
        usdc_out: trade.usdc_out,
        expires_at: pool.quote_expiry(env),
    })
}

pub(crate) fn buy(
    env: &Env,
    owner: Address,
    outcome: Outcome,
    usdc_in: i128,
    min_out: i128,
    expires_at: u64,
) -> Result<u128, MarketError> {
    guards::require_eligible_owner(env, &owner)?;
    owner.require_auth();

    let pool = OpenPool::load(env)?;
    let limits = pool.admit(env, usdc_in, min_out, expires_at)?;
    let trade = pool.price_buy(outcome, limits.size)?;

    limits.require_output(trade.shares_out)?;

    let fees = pool.accrued(trade.fee)?;

    collateral::liabilities(trade.book.backing, fees)?;

    let holding: Shares = storage::position(env, &owner).into();
    let held = holding
        .on(outcome.into())
        .checked_add(trade.shares_out)
        .ok_or(MarketError::Arithmetic)?;
    let balance = pool.require_backed(env)?;

    collateral::collect(env, &pool.config.usdc, &owner, usdc_in, balance)?;

    pool.record(env, trade.book, trade.reserves, fees);
    storage::set_position(env, &owner, holding.with(outcome.into(), held).into());
    storage::extend_instance(env);
    Bought {
        owner,
        outcome,
        usdc_in,
        fee: trade.fee,
        net: trade.net,
        shares_out: trade.shares_out,
        yes: trade.reserves.yes,
        no: trade.reserves.no,
    }
    .publish(env);

    Ok(trade.shares_out)
}

pub(crate) fn sell(
    env: &Env,
    owner: Address,
    outcome: Outcome,
    shares_in: i128,
    min_out: i128,
    expires_at: u64,
) -> Result<i128, MarketError> {
    guards::require_eligible_owner(env, &owner)?;
    owner.require_auth();

    let pool = OpenPool::load(env)?;
    let limits = pool.admit(env, shares_in, min_out, expires_at)?;
    let holding: Shares = storage::position(env, &owner).into();
    let remaining = holding
        .on(outcome.into())
        .checked_sub(limits.size)
        .ok_or(MarketError::InsufficientPosition)?;
    let trade = pool.price_sell(outcome, limits.size)?;

    limits.require_output(trade.usdc_out)?;

    let fees = pool.accrued(trade.fee)?;

    collateral::liabilities(trade.book.backing, fees)?;

    let balance = pool.require_backed(env)?;

    pool.record(env, trade.book, trade.reserves, fees);
    storage::set_position(env, &owner, holding.with(outcome.into(), remaining).into());

    let paid = collateral::pay(env, &pool.config.usdc, &owner, trade.usdc_out, balance)?;

    storage::extend_instance(env);
    Sold {
        owner,
        outcome,
        shares_in,
        gross: trade.gross,
        fee: trade.fee,
        usdc_out: trade.usdc_out,
        yes: trade.reserves.yes,
        no: trade.reserves.no,
    }
    .publish(env);

    Ok(paid)
}
