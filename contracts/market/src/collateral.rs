use soroban_sdk::{token::TokenClient, Address, Env, Executable};

use crate::error::MarketError;

const TESTNET_NETWORK_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44,
    0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];
pub(crate) const USDC_SAC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const USDC_ISSUER: &str = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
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

pub(crate) fn is_custody_address(env: &Env, address: &Address) -> bool {
    *address == Address::from_str(env, USDC_SAC) || *address == Address::from_str(env, USDC_ISSUER)
}

fn held(env: &Env, usdc: &Address) -> i128 {
    TokenClient::new(env, usdc).balance(&env.current_contract_address())
}

pub(crate) fn liabilities(backing: u128, fees: u128) -> Result<i128, MarketError> {
    backing
        .checked_add(fees)
        .and_then(|owed| i128::try_from(owed).ok())
        .ok_or(MarketError::Arithmetic)
}

pub(crate) fn require_backed(
    env: &Env,
    usdc: &Address,
    backing: u128,
    fees: u128,
) -> Result<i128, MarketError> {
    let balance = held(env, usdc);

    if balance < liabilities(backing, fees)? {
        return Err(MarketError::Invariant);
    }

    Ok(balance)
}

pub(crate) fn collect(
    env: &Env,
    usdc: &Address,
    from: &Address,
    amount: i128,
    balance_before: i128,
) -> Result<(), MarketError> {
    let balance_after = balance_before
        .checked_add(amount)
        .ok_or(MarketError::Arithmetic)?;

    TokenClient::new(env, usdc).transfer(from, env.current_contract_address(), &amount);

    if held(env, usdc) != balance_after {
        return Err(MarketError::Invariant);
    }

    Ok(())
}

pub(crate) fn pay(
    env: &Env,
    usdc: &Address,
    to: &Address,
    amount: u128,
    balance_before: i128,
) -> Result<i128, MarketError> {
    let paid = i128::try_from(amount).map_err(|_| MarketError::Arithmetic)?;
    let balance_after = balance_before
        .checked_sub(paid)
        .ok_or(MarketError::Arithmetic)?;

    if paid > 0 {
        TokenClient::new(env, usdc).transfer(&env.current_contract_address(), to, &paid);
    }

    if held(env, usdc) != balance_after {
        return Err(MarketError::Invariant);
    }

    Ok(paid)
}
