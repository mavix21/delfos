use soroban_sdk::{contractclient, contracttype, Address, BytesN, Env, Error, I256};

use crate::error::ResolverError;

use super::{check_reply, Normalized, Reading};

pub const DECIMALS: u32 = 18;

const PROXY: &str = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4";
const BTC_USD_FEED: [u8; 32] = [
    0x01, 0xa0, 0xb4, 0xd9, 0x20, 0x00, 0x03, 0x32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
];

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChainlinkRound {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

#[contractclient(name = "ChainlinkClient")]
pub trait Chainlink {
    fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Result<ChainlinkRound, Error>;
}

impl ChainlinkRound {
    pub fn normalized(&self) -> Normalized {
        if self.answer <= I256::from_i32(self.answer.env(), 0) {
            return Normalized::Unusable;
        }

        self.answer
            .to_i128()
            .and_then(|units| u128::try_from(units).ok())
            .map_or(Normalized::AboveRange, Normalized::At)
    }
}

pub fn address(env: &Env) -> Address {
    Address::from_str(env, PROXY)
}

pub fn feed(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &BTC_USD_FEED)
}

pub fn read(env: &Env) -> Result<Reading<ChainlinkRound>, ResolverError> {
    check_reply(ChainlinkClient::new(env, &address(env)).try_latest_round(&feed(env), &DECIMALS))
}
