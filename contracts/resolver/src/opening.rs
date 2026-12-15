use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{contracttype, Address, BytesN, Env, Symbol};

use crate::config::Config;
use crate::error::ResolverError;
use crate::market::{Finality, MarketClient, MarketState, Pool};
use crate::rules::Schedule;
use crate::{events, storage};

const RULES_VERSION: &str = "btc_higher_v1";

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoundTerms {
    pub start: u64,
    pub end: u64,
    pub rules_hash: BytesN<32>,
}

pub(crate) fn bind(env: &Env, market: Address, start: u64) -> Result<(), ResolverError> {
    let config = storage::config(env)?;

    config.factory.require_auth();

    let schedule =
        Schedule::new(start, u64::from(config.length)).ok_or(ResolverError::InvalidTime)?;
    let now = env.ledger().timestamp();

    if now < schedule.start.at {
        return Err(ResolverError::TooEarly);
    }

    if now >= schedule.start.opening_ends {
        return Err(ResolverError::WindowClosed);
    }

    if storage::binding(env, &market).is_some() {
        return Err(ResolverError::AlreadyBound);
    }

    let opening = storage::fixing(env, start).ok_or(ResolverError::MissingFixing)?;

    if opening.divergent() {
        return Err(ResolverError::DivergentOpening);
    }

    let (rules_hash, fee_bps) = listable(env, &config, &market, schedule)?;
    let terms = RoundTerms {
        start,
        end: schedule.end.at,
        rules_hash,
    };

    storage::bind(env, &market, start, fee_bps);
    events::bound(env, market, terms);

    Ok(())
}

pub(crate) fn round(env: &Env, market: &Address) -> Result<RoundTerms, ResolverError> {
    let (start, fee_bps) = storage::binding(env, market).ok_or(ResolverError::Unbound)?;
    let config = storage::config(env)?;
    let schedule =
        Schedule::new(start, u64::from(config.length)).ok_or(ResolverError::Invariant)?;

    Ok(RoundTerms {
        start,
        end: schedule.end.at,
        rules_hash: rules_hash(env, schedule, &config.provider, fee_bps),
    })
}

fn listable(
    env: &Env,
    config: &Config,
    market: &Address,
    schedule: Schedule,
) -> Result<(BytesN<32>, u32), ResolverError> {
    let target = MarketClient::new(env, market);
    let (Ok(Ok(terms)), Ok(Ok(state)), Ok(Ok(pool))) =
        (target.try_config(), target.try_state(), target.try_pool())
    else {
        return Err(ResolverError::MarketMismatch);
    };
    let rules_hash = rules_hash(env, schedule, &config.provider, terms.fee_bps);
    let untraded = MarketState {
        yes: 0,
        no: 0,
        backing: 0,
        finality: Finality::Open,
    };

    if terms.resolver != Some(env.current_contract_address())
        || terms.cutoff != schedule.end.at
        || terms.provider != config.provider
        || terms.rules_hash != rules_hash
        || state != untraded
        || pool != Pool::Empty
    {
        return Err(ResolverError::MarketMismatch);
    }

    Ok((rules_hash, terms.fee_bps))
}

fn rules_hash(env: &Env, schedule: Schedule, provider: &Address, fee_bps: u32) -> BytesN<32> {
    let preimage = (
        Symbol::new(env, RULES_VERSION),
        env.current_contract_address(),
        schedule.start.at,
        schedule.end.at,
        provider.clone(),
        fee_bps,
    )
        .to_xdr(env);

    env.crypto().sha256(&preimage).to_bytes()
}
