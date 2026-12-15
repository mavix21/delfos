use soroban_sdk::{symbol_short, Address, Bytes, Env, I256, U256};

use crate::config::Config;
use crate::error::ResolverError;
use crate::feeds::chainlink::ChainlinkRound;
use crate::feeds::redstone::RedStonePrice;
use crate::feeds::reflector::ReflectorPrice;
use crate::fixing::{ChainlinkCheck, Fixing, RedStoneCheck, Verdict};

pub(crate) fn config(env: &Env) -> Result<Config, ResolverError> {
    env.storage()
        .instance()
        .get(&symbol_short!("config"))
        .ok_or(ResolverError::Invariant)
}

pub(crate) fn set_config(env: &Env, config: &Config) {
    env.storage()
        .instance()
        .set(&symbol_short!("config"), config);
}

pub(crate) fn binding(env: &Env, market: &Address) -> Option<(u64, u32)> {
    let packed: u128 = env.storage().persistent().get(market)?;

    Some(((packed >> u32::BITS) as u64, packed as u32))
}

pub(crate) fn bind(env: &Env, market: &Address, start: u64, fee_bps: u32) {
    let packed = (u128::from(start) << u32::BITS) | u128::from(fee_bps);

    env.storage().persistent().set(market, &packed);
}

struct Evidence(Bytes);

impl Evidence {
    fn bytes(&mut self, len: u32) -> Bytes {
        let field = self.0.slice(..len);

        self.0 = self.0.slice(len..);
        field
    }

    fn take<const N: usize>(&mut self) -> [u8; N] {
        let mut field = [0; N];

        self.bytes(N as u32).copy_into_slice(&mut field);
        field
    }

    fn verdict(&mut self) -> Result<Verdict, u32> {
        match self.take::<1>()[0] {
            0 => Err(u32::from_be_bytes(self.take())),
            1 => Ok(Verdict::Agreeing),
            2 => Ok(Verdict::Divergent),
            3 => Ok(Verdict::Invalid),
            4 => Ok(Verdict::Future),
            5 => Ok(Verdict::Stale),
            6 => Ok(Verdict::Late),
            _ => soroban_sdk::panic_with_error!(self.0.env(), ResolverError::Invariant),
        }
    }

    fn record(&mut self, verdict: Verdict) {
        self.0.push_back(match verdict {
            Verdict::Agreeing => 1,
            Verdict::Divergent => 2,
            Verdict::Invalid => 3,
            Verdict::Future => 4,
            Verdict::Stale => 5,
            Verdict::Late => 6,
        });
    }

    fn unavailable(&mut self, error: u32) {
        self.0.push_back(0);
        self.0.extend_from_slice(&error.to_be_bytes());
    }
}

pub(crate) fn fixing(env: &Env, at: u64) -> Option<Fixing> {
    let mut evidence = Evidence(env.storage().persistent().get(&at)?);
    let captured_at = u64::from_be_bytes(evidence.take());
    let ledger = u32::from_be_bytes(evidence.take());
    let price = i128::from_be_bytes(evidence.take());
    let redstone = match evidence.verdict() {
        Err(error) => RedStoneCheck::Unavailable(error),
        Ok(verdict) => RedStoneCheck::Read(
            verdict,
            RedStonePrice {
                price: U256::from_be_bytes(env, &evidence.bytes(32)),
                package_timestamp: u64::from_be_bytes(evidence.take()),
                write_timestamp: u64::from_be_bytes(evidence.take()),
                decimals: u64::from_be_bytes(evidence.take()),
            },
        ),
    };
    let chainlink = match evidence.verdict() {
        Err(error) => ChainlinkCheck::Unavailable(error),
        Ok(verdict) => ChainlinkCheck::Read(
            verdict,
            ChainlinkRound {
                answer: I256::from_be_bytes(env, &evidence.bytes(32)),
                round_id: u64::from_be_bytes(evidence.take()),
                timestamp: u64::from_be_bytes(evidence.take()),
            },
        ),
    };

    Some(Fixing {
        t: at,
        captured_at,
        ledger,
        primary: ReflectorPrice {
            price,
            timestamp: at,
        },
        redstone,
        chainlink,
    })
}

pub(crate) fn set_fixing(env: &Env, fixing: &Fixing) {
    let mut evidence = Evidence(Bytes::new(env));

    evidence
        .0
        .extend_from_slice(&fixing.captured_at.to_be_bytes());
    evidence.0.extend_from_slice(&fixing.ledger.to_be_bytes());
    evidence
        .0
        .extend_from_slice(&fixing.primary.price.to_be_bytes());
    match &fixing.redstone {
        RedStoneCheck::Unavailable(error) => evidence.unavailable(*error),
        RedStoneCheck::Read(verdict, record) => {
            evidence.record(*verdict);
            evidence.0.append(&record.price.to_be_bytes());
            evidence
                .0
                .extend_from_slice(&record.package_timestamp.to_be_bytes());
            evidence
                .0
                .extend_from_slice(&record.write_timestamp.to_be_bytes());
            evidence.0.extend_from_slice(&record.decimals.to_be_bytes());
        }
    }
    match &fixing.chainlink {
        ChainlinkCheck::Unavailable(error) => evidence.unavailable(*error),
        ChainlinkCheck::Read(verdict, record) => {
            evidence.record(*verdict);
            evidence.0.append(&record.answer.to_be_bytes());
            evidence.0.extend_from_slice(&record.round_id.to_be_bytes());
            evidence
                .0
                .extend_from_slice(&record.timestamp.to_be_bytes());
        }
    }

    env.storage().persistent().set(&fixing.t, &evidence.0);
}
