use soroban_sdk::{contracttype, Env};

use crate::error::ResolverError;
use crate::feeds::chainlink::{self, ChainlinkRound};
use crate::feeds::redstone::{self, RedStonePrice};
use crate::feeds::reflector::{self, ReflectorPrice};
use crate::feeds::{Normalized, Reading};
use crate::rules::{self, Freshness, Slot};
use crate::{events, storage};

const MILLIS_PER_SECOND: u128 = 1_000;

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Agreeing,
    Divergent,
    Invalid,
    Future,
    Stale,
    Late,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RedStoneCheck {
    Read(Verdict, RedStonePrice),
    Unavailable(u32),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChainlinkCheck {
    Read(Verdict, ChainlinkRound),
    Unavailable(u32),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fixing {
    pub t: u64,
    pub captured_at: u64,
    pub ledger: u32,
    pub primary: ReflectorPrice,
    pub redstone: RedStoneCheck,
    pub chainlink: ChainlinkCheck,
}

impl Fixing {
    pub fn divergent(&self) -> bool {
        matches!(self.redstone, RedStoneCheck::Read(Verdict::Divergent, _))
            || matches!(self.chainlink, ChainlinkCheck::Read(Verdict::Divergent, _))
    }
}

struct Window {
    slot: Slot,
    now: u64,
    primary: u128,
}

impl Window {
    fn verdict(&self, observed: u64, units_per_second: u128, normalized: Normalized) -> Verdict {
        let freshness = rules::freshness(
            u128::from(observed),
            self.slot.at,
            self.now,
            units_per_second,
        );

        match (normalized, freshness) {
            (Normalized::Unusable, _) => Verdict::Invalid,
            (_, Freshness::Future) => Verdict::Future,
            (_, Freshness::Stale) => Verdict::Stale,
            (_, Freshness::Late) => Verdict::Late,
            (Normalized::At(check), Freshness::Fresh)
                if rules::diverges(self.primary, check) == Some(false) =>
            {
                Verdict::Agreeing
            }
            (Normalized::At(_) | Normalized::AboveRange, Freshness::Fresh) => Verdict::Divergent,
        }
    }

    fn redstone(&self, reading: Reading<RedStonePrice>) -> RedStoneCheck {
        let record = match reading {
            Reading::Record(record) => record,
            Reading::Unavailable(code) => return RedStoneCheck::Unavailable(code),
        };
        let written_in_the_future =
            u128::from(record.write_timestamp) > u128::from(self.now) * MILLIS_PER_SECOND;
        let normalized = if record.package_timestamp == 0
            || record.write_timestamp == 0
            || written_in_the_future
        {
            Normalized::Unusable
        } else {
            record.normalized()
        };
        let verdict = self.verdict(record.package_timestamp, MILLIS_PER_SECOND, normalized);

        RedStoneCheck::Read(verdict, record)
    }

    fn chainlink(&self, reading: Reading<ChainlinkRound>) -> ChainlinkCheck {
        let record = match reading {
            Reading::Record(record) => record,
            Reading::Unavailable(code) => return ChainlinkCheck::Unavailable(code),
        };
        let normalized = if record.timestamp == 0 {
            Normalized::Unusable
        } else {
            record.normalized()
        };
        let verdict = self.verdict(record.timestamp, 1, normalized);

        ChainlinkCheck::Read(verdict, record)
    }
}

pub(crate) fn fix(env: &Env, at: u64) -> Result<Fixing, ResolverError> {
    let slot = Slot::new(at).ok_or(ResolverError::InvalidTime)?;

    match storage::fixing(env, at) {
        Some(fixing) => Ok(fixing),
        None => capture(env, slot),
    }
}

pub(crate) fn capture(env: &Env, slot: Slot) -> Result<Fixing, ResolverError> {
    let now = env.ledger().timestamp();

    if now < slot.at {
        return Err(ResolverError::TooEarly);
    }

    if now >= slot.capture_ends {
        return Err(ResolverError::WindowClosed);
    }

    let primary = reflector::read(env, slot.at)?;
    let units = rules::primary_units(primary.price)
        .filter(|_| primary.timestamp == slot.at)
        .ok_or(ResolverError::PrimaryUnavailable)?;
    let window = Window {
        slot,
        now,
        primary: units,
    };
    let fixing = Fixing {
        t: slot.at,
        captured_at: now,
        ledger: env.ledger().sequence(),
        primary,
        redstone: window.redstone(redstone::read(env)?),
        chainlink: window.chainlink(chainlink::read(env)?),
    };

    storage::set_fixing(env, &fixing);
    storage::extend_instance(env);
    events::fixed(env, fixing.clone());

    Ok(fixing)
}
