use soroban_sdk::{contracttype, Address, BytesN, Env};

use crate::error::MarketError;
use crate::types::{Config, DataKey, Finality, Pool, Position, Reserves, Resolution, State};

pub(crate) fn config(env: &Env) -> Result<Config, MarketError> {
    let (rules_hash, cutoff, resolver, usdc, provider, fee_bps): (
        BytesN<32>,
        u64,
        Option<Address>,
        Address,
        Address,
        u32,
    ) = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(MarketError::Invariant)?;
    Ok(Config {
        rules_hash,
        cutoff,
        resolver,
        usdc,
        provider,
        fee_bps,
    })
}

pub(crate) fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(
        &DataKey::Config,
        &(
            config.rules_hash.clone(),
            config.cutoff,
            config.resolver.clone(),
            config.usdc.clone(),
            config.provider.clone(),
            config.fee_bps,
        ),
    );
}

#[contracttype]
#[derive(Clone, Copy)]
enum StoredFinality {
    Open = 0,
    Yes = 1,
    No = 2,
    Void = 3,
}

pub(crate) fn state(env: &Env) -> Result<State, MarketError> {
    let (yes, no, backing, finality): (u128, u128, u128, StoredFinality) = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(MarketError::Invariant)?;
    Ok(State {
        yes,
        no,
        backing,
        finality: match finality {
            StoredFinality::Open => Finality::Open,
            StoredFinality::Yes => Finality::Final(Resolution::Yes),
            StoredFinality::No => Finality::Final(Resolution::No),
            StoredFinality::Void => Finality::Final(Resolution::Void),
        },
    })
}

pub(crate) fn set_state(env: &Env, state: &State) {
    let finality = match state.finality {
        Finality::Open => StoredFinality::Open,
        Finality::Final(Resolution::Yes) => StoredFinality::Yes,
        Finality::Final(Resolution::No) => StoredFinality::No,
        Finality::Final(Resolution::Void) => StoredFinality::Void,
    };

    env.storage().instance().set(
        &DataKey::State,
        &(state.yes, state.no, state.backing, finality),
    );
}

#[contracttype]
#[derive(Clone)]
enum StoredPool {
    Empty,
    Funded(u128, u128, u128),
    Paid,
}

pub(crate) fn pool(env: &Env) -> Result<Pool, MarketError> {
    let stored = env
        .storage()
        .instance()
        .get(&DataKey::Pool)
        .ok_or(MarketError::Invariant)?;

    Ok(match stored {
        StoredPool::Empty => Pool::Empty,
        StoredPool::Funded(yes, no, fees) => Pool::Funded(Reserves { yes, no, fees }),
        StoredPool::Paid => Pool::Paid,
    })
}

pub(crate) fn set_pool(env: &Env, pool: &Pool) {
    let stored = match *pool {
        Pool::Empty => StoredPool::Empty,
        Pool::Funded(reserves) => StoredPool::Funded(reserves.yes, reserves.no, reserves.fees),
        Pool::Paid => StoredPool::Paid,
    };

    env.storage().instance().set(&DataKey::Pool, &stored);
}

pub(crate) fn position(env: &Env, owner: &Address) -> Position {
    env.storage()
        .persistent()
        .get::<_, (u128, u128)>(owner)
        .map(|(yes, no)| Position { yes, no })
        .unwrap_or_default()
}

pub(crate) fn set_position(env: &Env, owner: &Address, position: Position) {
    if position == Position::default() {
        env.storage().persistent().remove(owner);

        return;
    }

    env.storage()
        .persistent()
        .set(owner, &(position.yes, position.no));
}
