use market::Market;
use soroban_ledger_snapshot::LedgerSnapshot;
use soroban_sdk::testutils::EnvTestConfig;
use soroban_sdk::xdr::{self, Limits, WriteXdr};
use soroban_sdk::{
    contract, contractimpl, Address, Bytes, BytesN, ContractExecutable, Env, Val, Vec,
};

use crate::signing::issuer_entry;

pub const TESTNET_NETWORK_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44,
    0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];
pub const USDC_SAC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
pub const USDC_ISSUER: &str = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
pub const NOW: u64 = 1_800_000_000;
pub const CUTOFF: u64 = NOW + 300;
pub const FEE_BPS: u32 = 200;

#[contract]
pub struct Deployer;

#[contractimpl]
impl Deployer {
    pub fn deploy(env: Env, wasm_hash: BytesN<32>, salt: BytesN<32>, terms: Vec<Val>) -> Address {
        env.deployer()
            .with_current_contract(salt)
            .deploy_contract(ContractExecutable::Wasm(wasm_hash), terms)
    }
}

pub fn testnet() -> Env {
    let mut env = Env::from_ledger_snapshot(LedgerSnapshot {
        protocol_version: 30,
        sequence_number: 1_000,
        timestamp: NOW,
        network_id: TESTNET_NETWORK_ID,
        base_reserve: 5_000_000,
        min_persistent_entry_ttl: 120_960,
        min_temp_entry_ttl: 16,
        max_entry_ttl: 3_110_400,
        ledger_entries: std::vec![issuer_entry()],
    });

    env.set_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });

    env
}

pub fn issuer_id() -> xdr::AccountId {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });

    match xdr::ScAddress::from(&Address::from_str(&env, USDC_ISSUER)) {
        xdr::ScAddress::Account(account_id) => account_id,
        _ => panic!("the issuer is an account"),
    }
}

pub fn deploy_usdc(env: &Env) -> Address {
    let asset = xdr::Asset::CreditAlphanum4(xdr::AlphaNum4 {
        asset_code: xdr::AssetCode4(*b"USDC"),
        issuer: issuer_id(),
    })
    .to_xdr(Limits::none())
    .unwrap();

    let usdc = env
        .deployer()
        .with_stellar_asset(Bytes::from_slice(env, &asset))
        .deploy();

    assert_eq!(usdc, Address::from_str(env, USDC_SAC));

    usdc
}

pub fn rules_hash(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[7; 32])
}

pub fn register_market(
    env: &Env,
    resolver: Option<Address>,
    provider: &Address,
    fee_bps: u32,
) -> Address {
    env.register(
        Market,
        (rules_hash(env), CUTOFF, resolver, provider.clone(), fee_bps),
    )
}
