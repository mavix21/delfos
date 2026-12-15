use soroban_sdk::testutils::{EnvTestConfig, Ledger as _};
use soroban_sdk::{contract, contractimpl, Address, BytesN, ContractExecutable, Env, Val, Vec};

pub const TESTNET_NETWORK_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44,
    0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];
pub const USDC_SAC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
pub const USDC_ISSUER: &str = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
pub const NOW: u64 = 1_800_000_000;

#[contract]
pub struct Factory;

#[contractimpl]
impl Factory {
    pub fn deploy(env: Env, wasm_hash: BytesN<32>, salt: BytesN<32>, terms: Vec<Val>) -> Address {
        env.deployer()
            .with_current_contract(salt)
            .deploy_contract(ContractExecutable::Wasm(wasm_hash), terms)
    }
}

pub fn testnet() -> Env {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });

    env.ledger().set_network_id(TESTNET_NETWORK_ID);
    env.ledger().set_timestamp(NOW);

    env
}
