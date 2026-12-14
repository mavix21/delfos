use soroban_sdk::Env;

use crate::error::MarketError;
use crate::types::{Finality, Resolution, State};
use crate::{events, math, storage};

pub(crate) fn resolve(env: &Env, result: Resolution) -> Result<(), MarketError> {
    let config = storage::config(env)?;

    match &config.resolver {
        Some(resolver) => resolver.require_auth(),
        None if result != Resolution::Void => {
            return Err(MarketError::InvalidConfig);
        }
        None => {}
    }

    let state = storage::state(env)?;

    if state.finality != Finality::Open {
        return Err(MarketError::AlreadyResolved);
    }

    if env.ledger().timestamp() < config.cutoff {
        return Err(MarketError::TooEarly);
    }

    if !math::covers_final_claims(state.book(), result.into()) {
        return Err(MarketError::Invariant);
    }

    storage::set_state(
        env,
        &State {
            finality: Finality::Final(result),
            ..state
        },
    );
    storage::extend_instance(env);
    events::resolved(env, result);

    Ok(())
}
