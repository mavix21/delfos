use soroban_sdk::{contracttype, Address, BytesN, Env, Executable};

use crate::error::FactoryError;

const TESTNET_NETWORK_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44,
    0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];
const USDC_ISSUER: &str = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const STRKEY_LENGTH: usize = 56;
const MAX_FEE_BPS: u32 = 500;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub provider: Address,
    pub resolver: Address,
    pub resolver_hash: BytesN<32>,
    pub market_hash: BytesN<32>,
    pub fee_bps: u32,
}

pub(crate) fn admitted(
    env: &Env,
    provider: Address,
    resolver: Address,
    resolver_hash: BytesN<32>,
    market_hash: BytesN<32>,
    fee_bps: u32,
) -> Result<Config, FactoryError> {
    let on_testnet = env.ledger().network_id().to_array() == TESTNET_NETWORK_ID;
    let provider_is_house = provider.executable() == Some(Executable::Account)
        && provider != Address::from_str(env, USDC_ISSUER);
    let resolver_is_reserved = is_contract_id(&resolver) && resolver.executable().is_none();
    let hashes_are_set = resolver_hash.to_array() != [0; 32] && market_hash.to_array() != [0; 32];

    if !on_testnet
        || !provider_is_house
        || !resolver_is_reserved
        || !hashes_are_set
        || fee_bps > MAX_FEE_BPS
    {
        return Err(FactoryError::InvalidConfig);
    }

    Ok(Config {
        provider,
        resolver,
        resolver_hash,
        market_hash,
        fee_bps,
    })
}

fn is_contract_id(address: &Address) -> bool {
    let strkey = address.to_string();
    let mut text = [0; STRKEY_LENGTH];

    if strkey.len() as usize != STRKEY_LENGTH {
        return false;
    }

    strkey.copy_into_slice(&mut text);

    text[0] == b'C'
}
