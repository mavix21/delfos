use resolver::feeds::chainlink::ChainlinkRound;
use resolver::feeds::redstone::RedStonePrice;
use resolver::feeds::reflector::ReflectorPrice;
use resolver::{ChainlinkCheck, Fixed, Fixing, RedStoneCheck, ResolverError, Verdict};
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::Events as _;
use soroban_sdk::{Event as _, I256, U256};

use crate::doubles::Behavior;
use crate::world::{refused, World, CENT, START};

const AT: u64 = START;
const DOLLAR: u128 = 100 * CENT;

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
    world.env.as_contract(&world.resolver, || {
        let persistent = world.env.storage().persistent();
        let max_ttl = world.env.storage().max_ttl();

        assert_eq!(world.env.storage().instance().get_ttl(), max_ttl);

        for key in persistent.all().keys() {
            assert_eq!(persistent.get_ttl(&key), max_ttl);
        }
    });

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
    let world = World::new();

    world.at(AT + 30);
    world.agreeing_checks(AT);

    for (case, price, timestamp) in [
        ("previous tick", 1, AT - 300),
        ("next tick", 1, AT + 300),
        ("zero", 0, AT),
        ("negative", -1, AT),
        ("too large to compare", i128::MAX, AT),
    ] {
        world.feeds.primary(AT, price, timestamp);

        assert_eq!(
            refused(world.client().try_fix(&AT)),
            Some(ResolverError::PrimaryUnavailable),
            "{case}"
        );
    }

    world.primary(AT, 10_000);

    assert_eq!(world.fix(AT).primary.timestamp, AT);
}

#[test]
fn either_fresh_check_alone_seals_the_fixing_as_divergent() {
    let past_the_band = 10_150 * CENT + 1;
    let units = |dollars: u128| i128::try_from(dollars * DOLLAR).expect("fits");

    for (case, redstone, chainlink) in [
        ("redstone", 10_150_000_001, units(100)),
        (
            "chainlink",
            10_000_000_000,
            i128::try_from(past_the_band).expect("fits"),
        ),
        ("redstone beyond range", u128::MAX, units(100)),
    ] {
        let world = World::new();

        world.at(AT + 5);
        world.primary(AT, 10_000);
        world.redstone(redstone, AT * 1_000);
        world.chainlink(chainlink, AT);

        let fixing = world.fix(AT);

        assert!(fixing.divergent(), "{case}");

        world.agreeing_checks(AT);

        assert_eq!(world.fix(AT), fixing, "{case}");
    }
}

#[test]
fn a_failing_check_is_recorded_only_when_it_answers_with_a_contract_error() {
    let world = World::new();

    world.at(AT + 5);
    world.primary(AT, 10_000);
    world.agreeing_checks(AT);
    world.feeds.chainlink_behaves(Behavior::Panic);

    assert_eq!(
        refused(world.client().try_fix(&AT)),
        Some(ResolverError::CheckReadFailed)
    );
    assert_eq!(
        refused(world.client().try_fixing(&AT)),
        Some(ResolverError::MissingFixing)
    );

    world
        .feeds
        .redstone_behaves("read_price_data", Behavior::Refuse(7));
    world.feeds.chainlink_behaves(Behavior::Refuse(50));

    let fixing = world.fix(AT);

    assert_eq!(
        (fixing.redstone, fixing.chainlink),
        (
            RedStoneCheck::Unavailable(7),
            ChainlinkCheck::Unavailable(50)
        )
    );
}
