use resolver::{ChainlinkCheck, RedStoneCheck, Verdict};
use soroban_sdk::I256;

use crate::doubles::Round;
use crate::world::{World, START};

const AT: u64 = START;
const DOUBLE_PRICE_8: u128 = 20_000_000_000;
const DOUBLE_PRICE_18: i128 = 200_000_000_000_000_000_000;

#[derive(Clone, Copy)]
enum Answer {
    Units(i128),
    FarBelowZero,
}

fn captured(now: u64) -> World {
    let world = World::new();

    world.at(now);
    world.primary(AT, 10_000);
    world.agreeing_checks(AT);

    world
}

fn redstone_verdict(world: &World) -> Verdict {
    let fixing = world.fix(AT);
    let RedStoneCheck::Read(verdict, _) = fixing.redstone else {
        panic!("a redstone record");
    };

    assert_eq!(
        fixing.divergent(),
        verdict == Verdict::Divergent,
        "only a divergent check vetoes"
    );

    verdict
}

fn chainlink_verdict(world: &World) -> Verdict {
    let fixing = world.fix(AT);
    let ChainlinkCheck::Read(verdict, _) = fixing.chainlink else {
        panic!("a chainlink record");
    };

    assert_eq!(
        fixing.divergent(),
        verdict == Verdict::Divergent,
        "only a divergent check vetoes"
    );

    verdict
}

#[test]
fn a_redstone_price_counts_only_when_observed_around_the_fixing() {
    let early = AT + 5;
    let late = AT + 200;

    for (case, now, observed, verdict) in [
        (
            "lookback edge",
            late,
            (AT - 300) * 1_000,
            Verdict::Divergent,
        ),
        (
            "before lookback",
            late,
            (AT - 300) * 1_000 - 1,
            Verdict::Stale,
        ),
        (
            "window edge",
            late,
            (AT + 90) * 1_000 - 1,
            Verdict::Divergent,
        ),
        ("after window", late, (AT + 90) * 1_000, Verdict::Late),
        ("this instant", early, early * 1_000, Verdict::Divergent),
        (
            "a millisecond ahead",
            early,
            early * 1_000 + 1,
            Verdict::Future,
        ),
        ("no timestamp", early, 0, Verdict::Invalid),
    ] {
        let world = captured(now);

        world.redstone(DOUBLE_PRICE_8, observed);

        assert_eq!(redstone_verdict(&world), verdict, "{case}");
    }
}

#[test]
fn a_chainlink_round_counts_only_when_observed_around_the_fixing() {
    let early = AT + 5;
    let late = AT + 200;
    let double = Answer::Units(DOUBLE_PRICE_18);

    for (case, now, answer, observed, verdict) in [
        ("lookback edge", late, double, AT - 300, Verdict::Divergent),
        ("before lookback", late, double, AT - 301, Verdict::Stale),
        ("window edge", late, double, AT + 89, Verdict::Divergent),
        ("after window", late, double, AT + 90, Verdict::Late),
        ("a second ahead", early, double, early + 1, Verdict::Future),
        ("no timestamp", early, double, 0, Verdict::Invalid),
        ("no price", early, Answer::Units(0), AT, Verdict::Invalid),
        (
            "negative price",
            early,
            Answer::Units(-1),
            AT,
            Verdict::Invalid,
        ),
        (
            "negative beyond range",
            early,
            Answer::FarBelowZero,
            AT,
            Verdict::Invalid,
        ),
    ] {
        let world = captured(now);
        let answer = match answer {
            Answer::Units(units) => I256::from_i128(&world.env, units),
            Answer::FarBelowZero => I256::from_i32(&world.env, -1).shl(200),
        };

        world.feeds.chainlink(&Round {
            answer,
            round_id: 7,
            timestamp: observed,
        });

        assert_eq!(chainlink_verdict(&world), verdict, "{case}");
    }
}

#[test]
fn a_redstone_record_with_impossible_values_is_invalid() {
    let now = AT + 5;

    for (case, raw, written, decimals) in [
        ("no price", 0, AT * 1_000, 8),
        ("never written", DOUBLE_PRICE_8, 0, 8),
        (
            "written ahead of the ledger",
            DOUBLE_PRICE_8,
            now * 1_000 + 1,
            8,
        ),
        ("another scale", DOUBLE_PRICE_8, AT * 1_000, 18),
    ] {
        let world = captured(now);

        world.feeds.redstone_record(raw, AT * 1_000, written);
        world.feeds.redstone_decimals(decimals);

        let RedStoneCheck::Read(verdict, record) = world.fix(AT).redstone else {
            panic!("a redstone record");
        };

        assert_eq!(
            (verdict, record.decimals),
            (Verdict::Invalid, decimals),
            "{case}"
        );
    }
}
