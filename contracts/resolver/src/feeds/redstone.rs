use soroban_sdk::{contractclient, contracttype, Address, Env, Error, U256};

use crate::error::ResolverError;

use super::{check_reply, Normalized, Reading};

pub const DECIMALS: u32 = 8;

const FEED: &str = "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L";
const UNITS_PER_RAW: u128 = 10_000_000_000;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PublishedPrice {
    pub price: U256,
    pub package_timestamp: u64,
    pub write_timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RedStonePrice {
    pub price: U256,
    pub package_timestamp: u64,
    pub write_timestamp: u64,
    pub decimals: u64,
}

#[contractclient(name = "RedStoneClient")]
pub trait RedStone {
    fn read_price_data(env: Env) -> Result<PublishedPrice, Error>;
    fn decimals(env: Env) -> u64;
}

impl RedStonePrice {
    pub fn normalized(&self) -> Normalized {
        let zero = U256::from_u32(self.price.env(), 0);

        if self.decimals != u64::from(DECIMALS) || self.price == zero {
            return Normalized::Unusable;
        }

        self.price
            .to_u128()
            .and_then(|raw| raw.checked_mul(UNITS_PER_RAW))
            .map_or(Normalized::AboveRange, Normalized::At)
    }
}

pub fn address(env: &Env) -> Address {
    Address::from_str(env, FEED)
}

pub fn read(env: &Env) -> Result<Reading<RedStonePrice>, ResolverError> {
    let feed = RedStoneClient::new(env, &address(env));
    let published = match check_reply(feed.try_read_price_data())? {
        Reading::Record(published) => published,
        Reading::Unavailable(code) => return Ok(Reading::Unavailable(code)),
    };

    Ok(match check_reply(feed.try_decimals())? {
        Reading::Record(decimals) => Reading::Record(RedStonePrice {
            price: published.price,
            package_timestamp: published.package_timestamp,
            write_timestamp: published.write_timestamp,
            decimals,
        }),
        Reading::Unavailable(code) => Reading::Unavailable(code),
    })
}
