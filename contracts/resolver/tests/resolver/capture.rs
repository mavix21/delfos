use resolver::feeds::chainlink::ChainlinkRound;
use resolver::feeds::redstone::RedStonePrice;
use resolver::feeds::reflector::ReflectorPrice;
use resolver::{ChainlinkCheck, Fixed, Fixing, RedStoneCheck, ResolverError, Verdict};
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::Events as _;
use soroban_sdk::{Event as _, I256, U256};

use crate::doubles::Behavior;
use crate::world::{refused, Oracle, CENT, NOW};

const AT: u64 = NOW;
const DOLLAR: u128 = 100 * CENT;

#[test]
fn a_fixing_keeps_every_observation_and_is_never_replaced() {
    let oracle = Oracle::new();

    oracle.at(AT + 5);
    oracle.primary(AT, 10_000);
    oracle.redstone(10_150_000_000, AT * 1_000 + 1);
    oracle.chainlink(9_850 * 10_000_000_000_000_000, AT - 100);

    let fixing = oracle.fix(AT);
    let events = oracle
        .env
        .events()
        .all()
        .filter_by_contract(&oracle.resolver);
    let expected = Fixing {
        t: AT,
        captured_at: AT + 5,
        ledger: oracle.env.ledger().sequence(),
        primary: ReflectorPrice {
            price: 10_000_000_000_000_000,
            timestamp: AT,
        },
        redstone: RedStoneCheck::Read(
            Verdict::Agreeing,
            RedStonePrice {
                price: U256::from_u128(&oracle.env, 10_150_000_000),
                package_timestamp: AT * 1_000 + 1,
                write_timestamp: AT * 1_000 + 1,
                decimals: 8,
            },
        ),
        chainlink: ChainlinkCheck::Read(
            Verdict::Agreeing,
            ChainlinkRound {
                answer: I256::from_i128(&oracle.env, 9_850 * 10_000_000_000_000_000),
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
        .to_xdr(&oracle.env, &oracle.resolver)]
    );
    oracle.env.as_contract(&oracle.resolver, || {
        let persistent = oracle.env.storage().persistent();
        let max_ttl = oracle.env.storage().max_ttl();

        assert_eq!(oracle.env.storage().instance().get_ttl(), max_ttl);

        for key in persistent.all().keys() {
            assert_eq!(persistent.get_ttl(&key), max_ttl);
        }
    });

    oracle.at(AT + 5_000);
    oracle.primary(AT, 20_000);
    oracle.redstone(20_000_000_000, AT * 1_000);

    assert_eq!(oracle.fix(AT), expected);
    assert_eq!(oracle.client().fixing(&AT), expected);
}

#[test]
fn a_new_fixing_is_captured_only_inside_its_grace_window() {
    let oracle = Oracle::new();
    let last_slot = u64::MAX - u64::MAX % 300;

    oracle.primary(AT, 10_000);
    oracle.agreeing_checks(AT);
    oracle.feeds.reflector_behaves("base", Behavior::Panic);

    for (case, now, at, error) in [
        ("one second early", AT - 1, AT, ResolverError::TooEarly),
        ("grace over", AT + 900, AT, ResolverError::WindowClosed),
        ("zero", AT, 0, ResolverError::InvalidTime),
        ("off the grid", AT, AT + 1, ResolverError::InvalidTime),
        ("past the clock", AT, last_slot, ResolverError::InvalidTime),
    ] {
        oracle.at(now);

        assert_eq!(refused(oracle.client().try_fix(&at)), Some(error), "{case}");
    }

    assert_eq!(
        refused(oracle.client().try_fixing(&AT)),
        Some(ResolverError::MissingFixing)
    );

    oracle.feeds.reflector_behaves("base", Behavior::Answer);
    oracle.at(AT + 899);

    assert_eq!(oracle.fix(AT).captured_at, AT + 899);
}

#[test]
fn an_unusable_primary_leaves_the_slot_open_for_a_retry() {
    let oracle = Oracle::new();

    oracle.at(AT + 30);
    oracle.agreeing_checks(AT);

    for (case, price, timestamp) in [
        ("previous tick", 1, AT - 300),
        ("next tick", 1, AT + 300),
        ("zero", 0, AT),
        ("negative", -1, AT),
        ("too large to compare", i128::MAX, AT),
    ] {
        oracle.feeds.primary(AT, price, timestamp);

        assert_eq!(
            refused(oracle.client().try_fix(&AT)),
            Some(ResolverError::PrimaryUnavailable),
            "{case}"
        );
    }

    oracle.primary(AT, 10_000);

    assert_eq!(oracle.fix(AT).primary.timestamp, AT);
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
        let oracle = Oracle::new();

        oracle.at(AT + 5);
        oracle.primary(AT, 10_000);
        oracle.redstone(redstone, AT * 1_000);
        oracle.chainlink(chainlink, AT);

        let fixing = oracle.fix(AT);

        assert!(fixing.divergent(), "{case}");

        oracle.agreeing_checks(AT);

        assert_eq!(oracle.fix(AT), fixing, "{case}");
    }
}

#[test]
fn a_failing_check_is_recorded_only_when_it_answers_with_a_contract_error() {
    let oracle = Oracle::new();

    oracle.at(AT + 5);
    oracle.primary(AT, 10_000);
    oracle.agreeing_checks(AT);
    oracle.feeds.chainlink_behaves(Behavior::Panic);

    assert_eq!(
        refused(oracle.client().try_fix(&AT)),
        Some(ResolverError::CheckReadFailed)
    );
    assert_eq!(
        refused(oracle.client().try_fixing(&AT)),
        Some(ResolverError::MissingFixing)
    );

    oracle
        .feeds
        .redstone_behaves("read_price_data", Behavior::Refuse(7));
    oracle.feeds.chainlink_behaves(Behavior::Refuse(50));

    let fixing = oracle.fix(AT);

    assert_eq!(
        (fixing.redstone, fixing.chainlink),
        (
            RedStoneCheck::Unavailable(7),
            ChainlinkCheck::Unavailable(50)
        )
    );
}
