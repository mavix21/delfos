use proptest::prelude::*;
use resolver::rules::{closed_higher, diverges, primary_units, Schedule};
use soroban_sdk::{Env, U256};

const DOLLAR: u128 = 1_000_000_000_000_000_000;
const LARGEST_PRIMARY: u128 = u128::MAX / 10_000;
const LARGEST_RAW: i128 = (u128::MAX / 100_000_000) as i128;

#[test]
fn both_round_lengths_keep_their_ends_on_the_grid() {
    for (length, end) in [(300, 1_800_000_300), (900, 1_800_000_900)] {
        let schedule = Schedule::new(1_800_000_000, length).expect("a schedule");

        assert_eq!(
            (schedule.start.at, schedule.end.at),
            (1_800_000_000, end),
            "{length}"
        );
    }
}

#[test]
fn schedules_off_the_grid_or_past_the_clock_are_refused() {
    let last_start = u64::MAX - u64::MAX % 300;

    for (case, start, length) in [
        ("zero start", 0, 300),
        ("one second late", 1_800_000_001, 300),
        ("one second early", 1_799_999_999, 300),
        ("unsupported length", 1_800_000_000, 600),
        ("end overflows", last_start, 300),
        ("end deadline overflows", last_start - 600, 300),
    ] {
        assert_eq!(Schedule::new(start, length), None, "{case}");
    }
}

#[test]
fn a_round_closes_higher_only_above_its_opening() {
    for (case, closing, higher) in [
        ("one raw unit above", 6_000_000_000_000_001, true),
        ("tie", 6_000_000_000_000_000, false),
        ("one raw unit below", 5_999_999_999_999_999, false),
    ] {
        assert_eq!(
            closed_higher(6_000_000_000_000_000, closing),
            higher,
            "{case}"
        );
    }
}

#[test]
fn a_check_diverges_only_past_the_band() {
    let primary = 100 * DOLLAR;

    for (case, check, divergent) in [
        ("lower edge", 985 * DOLLAR / 10, false),
        ("below the lower edge", 985 * DOLLAR / 10 - 1, true),
        ("upper edge", 1_015 * DOLLAR / 10, false),
        ("above the upper edge", 1_015 * DOLLAR / 10 + 1, true),
    ] {
        assert_eq!(diverges(primary, check), Some(divergent), "{case}");
    }
}

#[test]
fn only_positive_primaries_that_fit_the_comparison_are_usable() {
    assert_eq!(primary_units(0), None);
    assert_eq!(primary_units(-1), None);
    assert_eq!(primary_units(1), Some(10_000));
    assert_eq!(
        primary_units(LARGEST_RAW),
        Some(LARGEST_RAW.unsigned_abs() * 10_000)
    );
    assert_eq!(primary_units(LARGEST_RAW + 1), None);
}

fn comparisons() -> impl Strategy<Value = (u128, u128)> {
    let primary = prop_oneof![
        Just(LARGEST_PRIMARY),
        1..=LARGEST_PRIMARY,
        1..=1_000_000 * DOLLAR
    ];

    primary.prop_flat_map(|primary| {
        let edge = primary / 200 * 3;
        let near_the_edge = (-3_i128..=3, any::<bool>()).prop_map(move |(nudge, above)| {
            let offset = edge.saturating_add_signed(nudge);

            if above {
                primary.saturating_add(offset)
            } else {
                primary.saturating_sub(offset)
            }
        });

        (Just(primary), prop_oneof![near_the_edge, any::<u128>()])
    })
}

proptest! {
    #[test]
    fn divergence_matches_widened_cross_multiplication((primary, check) in comparisons()) {
        let env = Env::default();
        let widened = |value: u128, factor: u32| {
            U256::from_u128(&env, value).mul(&U256::from_u32(&env, factor))
        };

        let expected = widened(primary.abs_diff(check), 10_000) > widened(primary, 150);

        prop_assert_eq!(diverges(primary, check), Some(expected));
    }
}
