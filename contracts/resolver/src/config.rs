use soroban_sdk::{contracttype, Address, BytesN, Env, Executable};

use crate::error::ResolverError;
use crate::feeds::{chainlink, redstone, reflector};
use crate::rules::{BAND_BPS, CAPTURE_GRACE, GRID, LOOKBACK, OPENING_WINDOW};

const TESTNET_NETWORK_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44,
    0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];
const USDC_SAC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const USDC_ISSUER: &str = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const LISTED_LENGTH: u32 = 300;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub factory: Address,
    pub provider: Address,
    pub length: u32,
    pub reflector: Address,
    pub redstone: Address,
    pub chainlink: Address,
    pub chainlink_feed: BytesN<32>,
    pub reflector_decimals: u32,
    pub redstone_decimals: u32,
    pub chainlink_decimals: u32,
    pub grid: u64,
    pub lookback: u64,
    pub band_bps: u32,
    pub opening_window: u64,
    pub capture_grace: u64,
}

pub(crate) fn admitted(
    env: &Env,
    factory: Address,
    provider: Address,
    length: u32,
) -> Result<Config, ResolverError> {
    let current = env.current_contract_address();
    let on_testnet = env.ledger().network_id().to_array() == TESTNET_NETWORK_ID;
    let factory_is_usable =
        factory != current && matches!(factory.executable(), Some(Executable::Wasm(_)));
    let provider_is_eligible = provider != current
        && provider != Address::from_str(env, USDC_SAC)
        && provider != Address::from_str(env, USDC_ISSUER);

    if !on_testnet || length != LISTED_LENGTH || !factory_is_usable || !provider_is_eligible {
        return Err(ResolverError::InvalidConfig);
    }

    Ok(Config {
        factory,
        provider,
        length,
        reflector: reflector::address(env),
        redstone: redstone::address(env),
        chainlink: chainlink::address(env),
        chainlink_feed: chainlink::feed(env),
        reflector_decimals: reflector::DECIMALS,
        redstone_decimals: redstone::DECIMALS,
        chainlink_decimals: chainlink::DECIMALS,
        grid: GRID,
        lookback: LOOKBACK,
        band_bps: BAND_BPS,
        opening_window: OPENING_WINDOW,
        capture_grace: CAPTURE_GRACE,
    })
}
