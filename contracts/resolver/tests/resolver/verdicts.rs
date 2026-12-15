use resolver::{ChainlinkCheck, RedStoneCheck, Verdict};

use crate::world::{World, START};

const AT: u64 = START;
const DOUBLE_PRICE_8: u128 = 20_000_000_000;
const DOUBLE_PRICE_18: i128 = 200_000_000_000_000_000_000;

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

    for (case, now, answer, observed, verdict) in [
        (
            "lookback edge",
            late,
            DOUBLE_PRICE_18,
            AT - 300,
            Verdict::Divergent,
        ),
        (
            "before lookback",
            late,
            DOUBLE_PRICE_18,
            AT - 301,
            Verdict::Stale,
        ),
        (
            "window edge",
            late,
            DOUBLE_PRICE_18,
            AT + 89,
            Verdict::Divergent,
        ),
        (
            "after window",
            late,
            DOUBLE_PRICE_18,
            AT + 90,
            Verdict::Late,
        ),
        (
            "a second ahead",
            early,
            DOUBLE_PRICE_18,
            early + 1,
            Verdict::Future,
        ),
        ("no timestamp", early, DOUBLE_PRICE_18, 0, Verdict::Invalid),
        ("no price", early, 0, AT, Verdict::Invalid),
        ("negative price", early, -1, AT, Verdict::Invalid),
    ] {
        let world = captured(now);

        world.chainlink(answer, observed);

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

        assert_eq!(redstone_verdict(&world), Verdict::Invalid, "{case}");
    }
}
