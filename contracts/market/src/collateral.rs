use soroban_sdk::{token::TokenClient, Address, Env, Executable};

use crate::error::MarketError;

const TESTNET_NETWORK_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44,
    0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];
const USDC_SAC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const USDC_DECIMALS: u32 = 7;

pub(crate) fn pinned_usdc(env: &Env) -> Result<Address, MarketError> {
    let usdc = Address::from_str(env, USDC_SAC);
    let is_pinned_asset = env.ledger().network_id().to_array() == TESTNET_NETWORK_ID
        && matches!(usdc.executable(), Some(Executable::StellarAsset))
        && TokenClient::new(env, &usdc).decimals() == USDC_DECIMALS;

    if !is_pinned_asset {
        return Err(MarketError::InvalidConfig);
    }

    Ok(usdc)
}
