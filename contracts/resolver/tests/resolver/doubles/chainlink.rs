use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, BytesN, Env, Val, I256};

use super::{reply, Slot};

const BTC_USD_FEED: [u8; 32] = [
    0x01, 0xa0, 0xb4, 0xd9, 0x20, 0x00, 0x03, 0x32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
];

#[contracttype]
#[derive(Clone)]
pub struct Round {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

#[contract]
pub struct ChainlinkDouble;

#[contractimpl]
impl ChainlinkDouble {
    pub fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Val {
        assert_eq!(
            (data_id.to_array(), decimals),
            (BTC_USD_FEED, 18),
            "the BTC/USD feed at 18 decimals"
        );

        reply(&env, "latest_round", || {
            env.storage()
                .instance()
                .get::<_, Round>(&Slot::Value(symbol_short!("round")))
                .expect("a published round")
        })
    }
}
