#![no_std]

use soroban_sdk::{contracttype, xdr::ToXdr, Address, BytesN, Env, String, Symbol};

pub const BOND: i128 = 100_000_000;
pub const WINDOW: u64 = 3600;
pub const DEADLINE: u64 = 86400;
pub const USDC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fixture {
    pub id: u32,
    pub home: String,
    pub away: String,
    pub kickoff: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Rules {
    pub question: Symbol,
    pub fixture: Fixture,
    pub provider: Address,
    pub arbiter: Address,
    pub resolver: Address,
    pub fee_bps: u32,
    pub bond: i128,
    pub window: u64,
    pub deadline: u64,
}

impl Rules {
    pub fn hash(&self, env: &Env) -> BytesN<32> {
        env.crypto().sha256(&self.to_xdr(env)).to_bytes()
    }
}
