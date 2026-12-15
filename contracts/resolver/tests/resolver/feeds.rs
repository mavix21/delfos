use resolver::feeds::{chainlink, redstone, reflector, Quote, Reading};
use resolver::ResolverError;
use soroban_sdk::{symbol_short, Env, I256, U256};

use crate::doubles::{Asset, Behavior, Feeds, PriceData, Round};
use crate::fixture::{testnet, Deployer, NOW};

type Breakage = fn(&Feeds);

const BTC_AT_18: u128 = 90_000 * 1_000_000_000_000_000_000;

fn invoked<T>(env: &Env, read: impl FnOnce() -> T) -> T {
    let caller = env.register(Deployer, ());

    env.as_contract(&caller, read)
}

fn published(price: U256) -> PriceData {
    PriceData {
        price,
        package_timestamp: NOW * 1_000,
        write_timestamp: NOW * 1_000,
    }
}

fn round(answer: I256) -> Round {
    Round {
        answer,
        round_id: 7,
        timestamp: NOW,
    }
}

fn quoted_redstone(env: &Env) -> Result<Quote, Reading<()>> {
    match invoked(env, || redstone::read(env)).expect("a reading") {
        Reading::Record(record) => Ok(record.quote()),
        Reading::Unavailable(code) => Err(Reading::Unavailable(code)),
    }
}

fn quoted_chainlink(env: &Env) -> Result<Quote, Reading<()>> {
    match invoked(env, || chainlink::read(env)).expect("a reading") {
        Reading::Record(record) => Ok(record.quote()),
        Reading::Unavailable(code) => Err(Reading::Unavailable(code)),
    }
}

#[test]
fn each_feed_is_decoded_at_its_own_scale() {
    let env = testnet();
    let feeds = Feeds::install(&env);
    let two_to_200 = U256::from_u32(&env, 1).shl(200);

    feeds.primary(NOW, 9_000_000_000_000_000_000, NOW);

    let primary = invoked(&env, || reflector::read(&env, NOW)).expect("a price");

    assert_eq!(
        (primary.price, primary.timestamp),
        (9_000_000_000_000_000_000, NOW)
    );

    for (case, price, quote) in [
        (
            "$90,000 at 8 decimals",
            U256::from_u128(&env, 9_000_000_000_000),
            Quote::At(BTC_AT_18),
        ),
        ("zero", U256::from_u32(&env, 0), Quote::Unusable),
        ("too large to narrow", two_to_200, Quote::AboveRange),
        (
            "too large to scale",
            U256::from_u128(&env, u128::MAX / 2),
            Quote::AboveRange,
        ),
    ] {
        feeds.redstone(&published(price));

        assert_eq!(quoted_redstone(&env), Ok(quote), "{case}");
    }

    feeds.redstone_decimals(9);
    feeds.redstone(&published(U256::from_u128(&env, 9_000_000_000_000)));

    assert_eq!(quoted_redstone(&env), Ok(Quote::Unusable), "wrong scale");

    let huge = I256::from_i32(&env, 1).shl(200);

    for (case, answer, quote) in [
        (
            "$90,000 at 18 decimals",
            I256::from_i128(&env, 90_000 * 1_000_000_000_000_000_000),
            Quote::At(BTC_AT_18),
        ),
        ("zero", I256::from_i32(&env, 0), Quote::Unusable),
        ("negative", I256::from_i32(&env, -1), Quote::Unusable),
        (
            "hugely negative",
            I256::from_i32(&env, 0).sub(&huge),
            Quote::Unusable,
        ),
        ("too large to narrow", huge.clone(), Quote::AboveRange),
    ] {
        feeds.chainlink(&round(answer));

        assert_eq!(quoted_chainlink(&env), Ok(quote), "{case}");
    }
}

#[test]
fn only_a_contract_error_marks_a_check_unavailable() {
    for (case, behavior, expected) in [
        ("contract error", Behavior::Refuse(50), Ok(50)),
        ("trap", Behavior::Panic, Err(ResolverError::CheckReadFailed)),
        (
            "malformed reply",
            Behavior::Garble,
            Err(ResolverError::CheckReadFailed),
        ),
    ] {
        let env = testnet();
        let feeds = Feeds::install(&env);

        feeds.redstone(&published(U256::from_u32(&env, 1)));
        feeds.chainlink(&round(I256::from_i32(&env, 1)));
        feeds.redstone_behaves("read_price_data", behavior);
        feeds.redstone_behaves("decimals", Behavior::Panic);
        feeds.chainlink_behaves(behavior);

        let redstone = invoked(&env, || redstone::read(&env));
        let chainlink = invoked(&env, || chainlink::read(&env));

        assert_eq!(
            redstone.map(|reading| match reading {
                Reading::Unavailable(code) => code,
                Reading::Record(_) => 0,
            }),
            expected,
            "redstone data: {case}"
        );
        assert_eq!(
            chainlink.map(|reading| match reading {
                Reading::Unavailable(code) => code,
                Reading::Record(_) => 0,
            }),
            expected,
            "chainlink: {case}"
        );

        feeds.redstone_behaves("read_price_data", Behavior::Answer);
        feeds.redstone_behaves("decimals", behavior);

        assert_eq!(
            invoked(&env, || redstone::read(&env)).map(|reading| match reading {
                Reading::Unavailable(code) => code,
                Reading::Record(_) => 0,
            }),
            expected,
            "redstone decimals: {case}"
        );
    }
}

#[test]
fn the_primary_is_unavailable_unless_its_whole_read_succeeds() {
    let usd = Asset::Other(symbol_short!("USD"));
    let eur = Asset::Other(symbol_short!("EUR"));
    let broken: [(&str, Breakage); 6] = [
        ("no price at that time", |_| {}),
        ("price refused", |feeds| {
            feeds.reflector_behaves("price", Behavior::Refuse(2));
        }),
        ("price traps", |feeds| {
            feeds.reflector_behaves("price", Behavior::Panic);
        }),
        ("price is malformed", |feeds| {
            feeds.reflector_behaves("price", Behavior::Garble);
        }),
        ("metadata refused", |feeds| {
            feeds.reflector_behaves("base", Behavior::Refuse(2));
        }),
        ("metadata is malformed", |feeds| {
            feeds.reflector_behaves("decimals", Behavior::Garble);
        }),
    ];
    let failures = |env: &Env| {
        invoked(env, || reflector::read(env, NOW))
            .map(|_| ())
            .expect_err("no usable primary")
    };

    for (case, breaking) in broken {
        let env = testnet();
        let feeds = Feeds::install(&env);

        if case != "no price at that time" {
            feeds.primary(NOW, 1, NOW);
        }

        breaking(&feeds);

        assert_eq!(failures(&env), ResolverError::PrimaryUnavailable, "{case}");
    }

    for (case, base, decimals, resolution) in [
        ("other base", eur, 14, 300),
        ("other scale", usd.clone(), 18, 300),
        ("other grid", usd, 14, 60),
    ] {
        let env = testnet();
        let feeds = Feeds::install(&env);

        feeds.primary(NOW, 1, NOW);
        feeds.reflector_metadata(base, decimals, resolution);

        assert_eq!(failures(&env), ResolverError::PrimaryUnavailable, "{case}");
    }
}
