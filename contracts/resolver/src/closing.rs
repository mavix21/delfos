use soroban_sdk::{contracttype, Address, Env};

use crate::error::ResolverError;
use crate::fixing::{self, Fixing};
use crate::market::{Finality, MarketClient, Resolution};
use crate::opening::RoundTerms;
use crate::rules::{self, Slot};
use crate::{events, storage};

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    MissingClose,
    Divergence,
    Higher,
    NotHigher,
}

pub(crate) fn resolve(env: &Env, market: Address) -> Result<Resolution, ResolverError> {
    let terms = storage::round(env, &market).ok_or(ResolverError::Unbound)?;
    let opening = storage::fixing(env, terms.start)
        .filter(|opening| !opening.divergent())
        .ok_or(ResolverError::Invariant)?;
    let target = MarketClient::new(env, &market);

    if target.state().finality != Finality::Open {
        return Err(ResolverError::AlreadyFinal);
    }

    if env.ledger().timestamp() < terms.end {
        return Err(ResolverError::TooEarly);
    }

    let closing = closing_fixing(env, &terms)?;
    let (result, reason) = judged(&opening, closing.as_ref());

    target.resolve(&result);

    if target.state().finality != Finality::Final(result) {
        return Err(ResolverError::Invariant);
    }

    storage::extend_instance(env);
    storage::extend_round(env, &market);
    storage::extend_fixing(env, terms.start);

    if closing.is_some() {
        storage::extend_fixing(env, terms.end);
    }

    events::finalized(env, market, &terms, result, reason);

    Ok(result)
}

fn closing_fixing(env: &Env, terms: &RoundTerms) -> Result<Option<Fixing>, ResolverError> {
    if let Some(stored) = storage::fixing(env, terms.end) {
        return Ok(Some(stored));
    }

    let slot = Slot::new(terms.end).ok_or(ResolverError::Invariant)?;

    if env.ledger().timestamp() >= slot.capture_ends {
        return Ok(None);
    }

    fixing::capture(env, slot).map(Some)
}

fn judged(opening: &Fixing, closing: Option<&Fixing>) -> (Resolution, Reason) {
    match closing {
        None => (Resolution::Void, Reason::MissingClose),
        Some(closing) if closing.divergent() => (Resolution::Void, Reason::Divergence),
        Some(closing) if rules::closed_higher(opening.primary.price, closing.primary.price) => {
            (Resolution::Yes, Reason::Higher)
        }
        Some(_) => (Resolution::No, Reason::NotHigher),
    }
}
