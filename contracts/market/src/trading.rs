use soroban_sdk::Env;

use crate::error::MarketError;
use crate::types::{BuyQuote, Config, Outcome, Reserves, SellQuote, State};
use crate::{guards, math, storage};

const QUOTE_SECONDS: u64 = 30;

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
