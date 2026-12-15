use soroban_sdk::{Address, BytesN, Env};

use crate::error::MarketError;
use crate::types::{Config, Finality, Pool, Position, Reserves, Resolution, State};

const _: () = assert!(crate::math::MAX_SUPPLY <= u64::MAX as u128);

fn shares(yes: u128, no: u128) -> u128 {
    assert!(yes <= crate::math::MAX_SUPPLY && no <= crate::math::MAX_SUPPLY);
    (yes << u64::BITS) | no
}

fn outcomes(shares: u128) -> (u128, u128) {
    (shares >> u64::BITS, shares & u128::from(u64::MAX))
}

type Record = (
    BytesN<32>,
    u64,
    Option<Address>,
    Address,
    u32,
    BytesN<25>,
    BytesN<33>,
);

fn record(env: &Env) -> Result<Record, MarketError> {
    env.storage()
        .instance()
        .get(&())
        .ok_or(MarketError::Invariant)
}

pub(crate) fn config(env: &Env) -> Result<Config, MarketError> {
    let (rules_hash, cutoff, resolver, provider, fee_bps, _, _) = record(env)?;

    Ok(Config {
        rules_hash,
        cutoff,
        resolver,
        usdc: Address::from_str(env, crate::collateral::USDC_SAC),
        provider,
        fee_bps,
    })
}

pub(crate) fn initialize(env: &Env, config: &Config) {
    let market: Record = (
        config.rules_hash.clone(),
        config.cutoff,
        config.resolver.clone(),
        config.provider.clone(),
        config.fee_bps,
        BytesN::from_array(env, &[0; 25]),
        BytesN::from_array(env, &[0; 33]),
    );
    env.storage().instance().set(&(), &market);
}

pub(crate) fn state(env: &Env) -> Result<State, MarketError> {
    let (_, _, _, _, _, state, _) = record(env)?;
    let bytes = state.to_array();
    let (supply, rest) = bytes
        .split_first_chunk::<16>()
        .ok_or(MarketError::Invariant)?;
    let (backing, tag) = rest
        .split_first_chunk::<8>()
        .ok_or(MarketError::Invariant)?;
    let (yes, no) = outcomes(u128::from_be_bytes(*supply));
    let finality = match tag {
        [0] => Finality::Open,
        [1] => Finality::Final(Resolution::Yes),
        [2] => Finality::Final(Resolution::No),
        [3] => Finality::Final(Resolution::Void),
        _ => return Err(MarketError::Invariant),
    };

    Ok(State {
        yes,
        no,
        backing: u128::from(u64::from_be_bytes(*backing)),
        finality,
    })
}

pub(crate) fn set_state(env: &Env, state: &State) -> Result<(), MarketError> {
    update(env, state, None)
}

pub(crate) fn update(env: &Env, state: &State, pool: Option<&Pool>) -> Result<(), MarketError> {
    let mut market = record(env)?;
    let backing = u64::try_from(state.backing).map_err(|_| MarketError::Invariant)?;
    let mut bytes = [0; 25];

    bytes[..16].copy_from_slice(&shares(state.yes, state.no).to_be_bytes());
    bytes[16..24].copy_from_slice(&backing.to_be_bytes());
    bytes[24] = match state.finality {
        Finality::Open => 0,
        Finality::Final(Resolution::Yes) => 1,
        Finality::Final(Resolution::No) => 2,
        Finality::Final(Resolution::Void) => 3,
    };
    market.5 = BytesN::from_array(env, &bytes);
    if let Some(pool) = pool {
        market.6 = encode_pool(env, pool);
    }

    env.storage().instance().set(&(), &market);
    Ok(())
}

pub(crate) fn pool(env: &Env) -> Result<Pool, MarketError> {
    let (_, _, _, _, _, _, pool) = record(env)?;
    let bytes = pool.to_array();
    let (supply, rest) = bytes
        .split_first_chunk::<16>()
        .ok_or(MarketError::Invariant)?;
    let (fees, tag) = rest
        .split_first_chunk::<16>()
        .ok_or(MarketError::Invariant)?;

    match tag {
        [0] => Ok(Pool::Empty),
        [1] => {
            let (yes, no) = outcomes(u128::from_be_bytes(*supply));
            Ok(Pool::Funded(Reserves {
                yes,
                no,
                fees: u128::from_be_bytes(*fees),
            }))
        }
        [2] => Ok(Pool::Paid),
        _ => Err(MarketError::Invariant),
    }
}

fn encode_pool(env: &Env, pool: &Pool) -> BytesN<33> {
    let mut bytes = [0; 33];

    bytes[32] = match pool {
        Pool::Empty => 0,
        Pool::Funded(reserves) => {
            bytes[..16].copy_from_slice(&shares(reserves.yes, reserves.no).to_be_bytes());
            bytes[16..32].copy_from_slice(&reserves.fees.to_be_bytes());
            1
        }
        Pool::Paid => 2,
    };
    BytesN::from_array(env, &bytes)
}

pub(crate) fn position(env: &Env, owner: &Address) -> Position {
    env.storage()
        .persistent()
        .get(owner)
        .map(outcomes)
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
        .set(owner, &shares(position.yes, position.no));
}
