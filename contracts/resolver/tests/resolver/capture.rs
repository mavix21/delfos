use resolver::feeds::chainlink::ChainlinkRound;
use resolver::feeds::redstone::RedStonePrice;
use resolver::feeds::reflector::ReflectorPrice;
use resolver::{ChainlinkCheck, Fixed, Fixing, RedStoneCheck, ResolverError, Verdict};
use soroban_sdk::testutils::Events as _;
use soroban_sdk::{symbol_short, Event as _, I256, U256};

use crate::doubles::{Asset, Behavior, PriceData, Round};
use crate::world::{refused, World, START};

const AT: u64 = START;

type Arrangement = fn(&World);
type Outcome = Result<(Option<u32>, Option<u32>), ResolverError>;

#[test]
fn a_fixing_keeps_every_observation_and_is_never_replaced() {
    let world = World::new();

    world.at(AT + 5);
    world.primary(AT, 10_000);
    world.redstone(10_150_000_000, AT * 1_000 + 1);
    world.chainlink(9_850 * 10_000_000_000_000_000, AT - 100);

    let fixing = world.fix(AT);
    let events = world.env.events().all().filter_by_contract(&world.resolver);
    let expected = Fixing {
        t: AT,
        captured_at: AT + 5,
        ledger: world.env.ledger().sequence(),
        primary: ReflectorPrice {
            price: 10_000_000_000_000_000,
            timestamp: AT,
        },
        redstone: RedStoneCheck::Read(
            Verdict::Agreeing,
            RedStonePrice {
                price: U256::from_u128(&world.env, 10_150_000_000),
                package_timestamp: AT * 1_000 + 1,
                write_timestamp: AT * 1_000 + 1,
                decimals: 8,
            },
        ),
        chainlink: ChainlinkCheck::Read(
            Verdict::Agreeing,
            ChainlinkRound {
                answer: I256::from_i128(&world.env, 9_850 * 10_000_000_000_000_000),
                round_id: 7,
                timestamp: AT - 100,
            },
        ),
    };

    assert_eq!(fixing, expected);
    assert_eq!(
        events,
        std::vec![Fixed {
            t: AT,
            fixing: expected.clone()
        }
        .to_xdr(&world.env, &world.resolver)]
    );

    world.at(AT + 5_000);
    world.primary(AT, 20_000);
    world.redstone(20_000_000_000, AT * 1_000);

    assert_eq!(world.fix(AT), expected);
    assert_eq!(world.client().fixing(&AT), expected);
}

#[test]
fn a_new_fixing_is_captured_only_inside_its_grace_window() {
    let world = World::new();
    let last_slot = u64::MAX - u64::MAX % 300;

    world.primary(AT, 10_000);
    world.agreeing_checks(AT);
    world.feeds.reflector_behaves("base", Behavior::Panic);

    for (case, now, at, error) in [
        ("one second early", AT - 1, AT, ResolverError::TooEarly),
        ("grace over", AT + 900, AT, ResolverError::WindowClosed),
        ("zero", AT, 0, ResolverError::InvalidTime),
        ("off the grid", AT, AT + 1, ResolverError::InvalidTime),
        ("past the clock", AT, last_slot, ResolverError::InvalidTime),
    ] {
        world.at(now);

        assert_eq!(refused(world.client().try_fix(&at)), Some(error), "{case}");
    }

    assert_eq!(
        refused(world.client().try_fixing(&AT)),
        Some(ResolverError::MissingFixing)
    );

    world.feeds.reflector_behaves("base", Behavior::Answer);
    world.at(AT + 899);

    assert_eq!(world.fix(AT).captured_at, AT + 899);
}

#[test]
fn an_unusable_primary_leaves_the_slot_open_for_a_retry() {
    let breakages: [(&str, Arrangement); 13] = [
        ("no price at that time", |_| {}),
        ("previous tick", |world| {
            world.feeds.primary(AT, 1, AT - 300);
        }),
        ("next tick", |world| world.feeds.primary(AT, 1, AT + 300)),
        ("zero", |world| world.primary(AT, 0)),
        ("negative", |world| world.primary(AT, -1)),
        ("too large to compare", |world| {
            world.feeds.primary(AT, i128::MAX, AT);
        }),
        ("price refused", |world| {
            world.feeds.reflector_behaves("price", Behavior::Refuse(2));
        }),
        ("price traps", |world| {
            world.feeds.reflector_behaves("price", Behavior::Panic);
        }),
        ("price is malformed", |world| {
            world.feeds.reflector_behaves("price", Behavior::Garble);
        }),
        ("metadata refused", |world| {
            world.feeds.reflector_behaves("base", Behavior::Refuse(2));
        }),
        ("another base", |world| {
            let euro = Asset::Other(symbol_short!("EUR"));

            world.primary(AT, 10_000);
            world.feeds.reflector_metadata(euro, 14, 300);
        }),
        ("another scale", |world| {
            let dollar = Asset::Other(symbol_short!("USD"));

            world.primary(AT, 10_000);
            world.feeds.reflector_metadata(dollar, 18, 300);
        }),
        ("another grid", |world| {
            let dollar = Asset::Other(symbol_short!("USD"));

            world.primary(AT, 10_000);
            world.feeds.reflector_metadata(dollar, 14, 60);
        }),
    ];

    for (case, breaking) in breakages {
        let world = World::new();

        world.at(AT + 30);
        world.agreeing_checks(AT);
        breaking(&world);

        assert_eq!(
            refused(world.client().try_fix(&AT)),
            Some(ResolverError::PrimaryUnavailable),
            "{case}"
        );

        for function in ["base", "price"] {
            world.feeds.reflector_behaves(function, Behavior::Answer);
        }

        let dollar = Asset::Other(symbol_short!("USD"));

        world.feeds.reflector_metadata(dollar, 14, 300);
        world.primary(AT, 10_000);

        assert_eq!(world.fix(AT).primary.timestamp, AT, "{case}");
    }
}

#[test]
fn either_fresh_check_alone_seals_the_fixing_as_divergent() {
    let breakages: [(&str, Arrangement); 5] = [
        ("redstone", |world| {
            world.redstone(10_150_000_001, AT * 1_000);
        }),
        ("chainlink", |world| {
            world.chainlink(101_500_000_000_000_000_001, AT);
        }),
        ("redstone too large to scale", |world| {
            world.redstone(u128::MAX, AT * 1_000);
        }),
        ("redstone too large to narrow", |world| {
            world.feeds.redstone(&PriceData {
                price: U256::from_u32(&world.env, 1).shl(200),
                package_timestamp: AT * 1_000,
                write_timestamp: AT * 1_000,
            });
        }),
        ("chainlink too large to narrow", |world| {
            world.feeds.chainlink(&Round {
                answer: I256::from_i32(&world.env, 1).shl(200),
                round_id: 7,
                timestamp: AT,
            });
        }),
    ];

    for (case, breaking) in breakages {
        let world = World::new();

        world.at(AT + 5);
        world.primary(AT, 10_000);
        world.agreeing_checks(AT);
        breaking(&world);

        let fixing = world.fix(AT);

        assert!(fixing.divergent(), "{case}");

        world.agreeing_checks(AT);

        assert_eq!(world.fix(AT), fixing, "{case}");
    }
}

fn unavailable(fixing: &Fixing) -> (Option<u32>, Option<u32>) {
    let redstone = match fixing.redstone {
        RedStoneCheck::Unavailable(code) => Some(code),
        RedStoneCheck::Read(..) => None,
    };
    let chainlink = match fixing.chainlink {
        ChainlinkCheck::Unavailable(code) => Some(code),
        ChainlinkCheck::Read(..) => None,
    };

    (redstone, chainlink)
}

#[test]
fn only_a_contract_error_lets_a_fixing_go_on_without_a_check() {
    let unreadable = Err(ResolverError::CheckReadFailed);
    let breakages: [(&str, Arrangement, Outcome); 9] = [
        (
            "redstone data refused before its scale is read",
            |world| {
                world
                    .feeds
                    .redstone_behaves("read_price_data", Behavior::Refuse(7));
                world.feeds.redstone_behaves("decimals", Behavior::Panic);
            },
            Ok((Some(7), None)),
        ),
        (
            "redstone scale refused",
            |world| {
                world
                    .feeds
                    .redstone_behaves("decimals", Behavior::Refuse(9));
            },
            Ok((Some(9), None)),
        ),
        (
            "both refused",
            |world| {
                world
                    .feeds
                    .redstone_behaves("read_price_data", Behavior::Refuse(7));
                world.feeds.chainlink_behaves(Behavior::Refuse(50));
            },
            Ok((Some(7), Some(50))),
        ),
        (
            "redstone data traps",
            |world| {
                world
                    .feeds
                    .redstone_behaves("read_price_data", Behavior::Panic);
            },
            unreadable,
        ),
        (
            "redstone data is malformed",
            |world| {
                world
                    .feeds
                    .redstone_behaves("read_price_data", Behavior::Garble);
            },
            unreadable,
        ),
        (
            "redstone scale traps",
            |world| world.feeds.redstone_behaves("decimals", Behavior::Panic),
            unreadable,
        ),
        (
            "redstone scale is malformed",
            |world| world.feeds.redstone_behaves("decimals", Behavior::Garble),
            unreadable,
        ),
        (
            "chainlink traps",
            |world| world.feeds.chainlink_behaves(Behavior::Panic),
            unreadable,
        ),
        (
            "chainlink is malformed",
            |world| world.feeds.chainlink_behaves(Behavior::Garble),
            unreadable,
        ),
    ];

    for (case, breaking, outcome) in breakages {
        let world = World::new();

        world.at(AT + 5);
        world.primary(AT, 10_000);
        world.agreeing_checks(AT);
        breaking(&world);

        let captured = match world.client().try_fix(&AT) {
            Ok(fixing) => Ok(fixing.expect("a fixing")),
            Err(error) => Err(error.expect("a resolver error")),
        };

        assert_eq!(
            captured.as_ref().map(unavailable).map_err(|error| *error),
            outcome,
            "{case}"
        );
        assert_eq!(
            world
                .client()
                .try_fixing(&AT)
                .ok()
                .and_then(Result::ok)
                .as_ref(),
            captured.as_ref().ok(),
            "{case}"
        );
        assert!(!captured.is_ok_and(|fixing| fixing.divergent()), "{case}");
    }
}
