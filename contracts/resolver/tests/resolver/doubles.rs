mod chainlink;
mod redstone;
mod reflector;

use soroban_sdk::{
    contracttype, panic_with_error, symbol_short, Address, Env, Error, IntoVal, Symbol, Val, U256,
};

pub use chainlink::{ChainlinkDouble, Round};
pub use redstone::{PriceData, RedStoneDouble};
pub use reflector::{Asset, ReflectorDouble, ReflectorRecord};

pub const REFLECTOR: &str = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
pub const REDSTONE: &str = "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L";
pub const CHAINLINK: &str = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4";

#[contracttype]
#[derive(Clone, Copy, Debug)]
pub enum Behavior {
    Answer,
    Refuse(u32),
    Panic,
    Garble,
}

#[contracttype]
#[derive(Clone)]
pub enum Slot {
    Behavior(Symbol),
    Value(Symbol),
    Price(u64),
}

fn reply<T: IntoVal<Env, Val>>(env: &Env, function: &str, answer: impl FnOnce() -> T) -> Val {
    let behavior = env
        .storage()
        .instance()
        .get(&Slot::Behavior(Symbol::new(env, function)))
        .unwrap_or(Behavior::Answer);

    match behavior {
        Behavior::Answer => answer().into_val(env),
        Behavior::Refuse(code) => panic_with_error!(env, Error::from_contract_error(code)),
        Behavior::Panic => panic!("the feed traps"),
        Behavior::Garble => symbol_short!("garble").into_val(env),
    }
}

pub struct Feeds {
    env: Env,
    reflector: Address,
    redstone: Address,
    chainlink: Address,
}

impl Feeds {
    pub fn install(env: &Env) -> Self {
        let reflector = Address::from_str(env, REFLECTOR);
        let redstone = Address::from_str(env, REDSTONE);
        let chainlink = Address::from_str(env, CHAINLINK);

        env.register_at(&reflector, ReflectorDouble, ());
        env.register_at(&redstone, RedStoneDouble, ());
        env.register_at(&chainlink, ChainlinkDouble, ());

        let feeds = Self {
            env: env.clone(),
            reflector,
            redstone,
            chainlink,
        };

        feeds.reflector_metadata(Asset::Other(symbol_short!("USD")), 14, 300);
        feeds.redstone_decimals(8);

        feeds
    }

    fn set<T: IntoVal<Env, Val>>(&self, feed: &Address, slot: &Slot, value: &T) {
        self.env
            .as_contract(feed, || self.env.storage().instance().set(slot, value));
    }

    fn behave(&self, feed: &Address, function: &str, behavior: Behavior) {
        let slot = Slot::Behavior(Symbol::new(&self.env, function));

        self.set(feed, &slot, &behavior);
    }

    pub fn reflector_behaves(&self, function: &str, behavior: Behavior) {
        self.behave(&self.reflector, function, behavior);
    }

    pub fn redstone_behaves(&self, function: &str, behavior: Behavior) {
        self.behave(&self.redstone, function, behavior);
    }

    pub fn chainlink_behaves(&self, behavior: Behavior) {
        self.behave(&self.chainlink, "latest_round", behavior);
    }

    pub fn reflector_metadata(&self, base: Asset, decimals: u32, resolution: u32) {
        self.set(&self.reflector, &Slot::Value(symbol_short!("base")), &base);
        self.set(
            &self.reflector,
            &Slot::Value(symbol_short!("decimals")),
            &decimals,
        );
        self.set(
            &self.reflector,
            &Slot::Value(symbol_short!("tick")),
            &resolution,
        );
    }

    pub fn primary(&self, at: u64, price: i128, timestamp: u64) {
        self.set(
            &self.reflector,
            &Slot::Price(at),
            &ReflectorRecord { price, timestamp },
        );
    }

    pub fn redstone(&self, data: &PriceData) {
        self.set(&self.redstone, &Slot::Value(symbol_short!("data")), data);
    }

    pub fn redstone_record(&self, raw: u128, package_timestamp: u64, write_timestamp: u64) {
        self.redstone(&PriceData {
            price: U256::from_u128(&self.env, raw),
            package_timestamp,
            write_timestamp,
        });
    }

    pub fn redstone_decimals(&self, decimals: u64) {
        self.set(
            &self.redstone,
            &Slot::Value(symbol_short!("decimals")),
            &decimals,
        );
    }

    pub fn chainlink(&self, round: &Round) {
        self.set(&self.chainlink, &Slot::Value(symbol_short!("round")), round);
    }
}
