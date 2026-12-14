use market::math::{buy, fee, sell, Book, Buy, MathError, Outcome, Sell, Shares, BPS, MAX_SUPPLY};
use proptest::prelude::*;

#[derive(Clone, Copy, Debug)]
struct Pool {
    backing: u128,
    reserves: Shares,
}

impl Pool {
    fn new(backing: u128, yes: u128, no: u128) -> Self {
        Self {
            backing,
            reserves: Shares { yes, no },
        }
    }

    fn book(self) -> Book {
        covered(self.backing)
    }

    fn product(self) -> u128 {
        self.reserves.yes * self.reserves.no
    }
}

fn covered(backing: u128) -> Book {
    Book {
        supply: Shares {
            yes: backing,
            no: backing,
        },
        backing,
    }
}

fn reserve(backing: u128) -> impl Strategy<Value = u128> {
    let edge = backing.min(4);

    prop_oneof![
        4 => 1..=backing,
        1 => 1..=edge,
        1 => (backing - edge + 1)..=backing,
    ]
}

fn pool() -> impl Strategy<Value = Pool> {
    prop_oneof![
        2 => 1..=64_u128,
        2 => 1..=1_000_000_000_u128,
        1 => 1..=MAX_SUPPLY,
        2 => (MAX_SUPPLY - 64)..=MAX_SUPPLY,
    ]
    .prop_flat_map(|backing| (Just(backing), reserve(backing), reserve(backing)))
    .prop_map(|(backing, yes, no)| Pool::new(backing, yes, no))
}

fn rate() -> impl Strategy<Value = u32> {
    prop_oneof![Just(0), Just(200), Just(500), 0..=500_u32]
}

fn outcome() -> impl Strategy<Value = Outcome> {
    prop_oneof![Just(Outcome::Yes), Just(Outcome::No)]
}

fn size() -> impl Strategy<Value = u128> {
    prop_oneof![
        3 => 1..=64_u128,
        3 => 1..=1_000_000_000_u128,
        2 => 1..=MAX_SUPPLY,
        1 => (1..=1_000_000_u128).prop_map(|units| units * BPS),
    ]
}

fn net_of(usdc_in: u128, fee_bps: u32) -> u128 {
    usdc_in - fee(usdc_in, fee_bps).unwrap()
}

fn quote(pool: Pool, outcome: Outcome, usdc_in: u128, fee_bps: u32) -> Result<Buy, MathError> {
    buy(pool.book(), pool.reserves, outcome, usdc_in, fee_bps)
}

fn check_buy(
    pool: Pool,
    outcome: Outcome,
    usdc_in: u128,
    fee_bps: u32,
) -> Result<Option<Buy>, TestCaseError> {
    let net = net_of(usdc_in, fee_bps);
    let result = quote(pool, outcome, usdc_in, fee_bps);

    if net == 0 {
        prop_assert_eq!(result, Err(MathError::DustTrade));

        return Ok(None);
    }

    if net > MAX_SUPPLY - pool.backing {
        prop_assert_eq!(result, Err(MathError::SupplyLimit));

        return Ok(None);
    }

    let trade = result.map_err(|error| TestCaseError::fail(format!("{error:?}")))?;
    let selected = pool.reserves.on(outcome);
    let other = pool.reserves.on(outcome.other());
    let kept = selected + net - trade.shares_out;

    prop_assert_eq!(trade.net, net);
    prop_assert_eq!(trade.fee, usdc_in - net);
    prop_assert!(trade.shares_out > 0);
    prop_assert!(kept >= 1);
    prop_assert!(kept * (other + net) >= pool.product());
    prop_assert!((kept - 1) * (other + net) < pool.product());
    prop_assert_eq!(trade.reserves.on(outcome), kept);
    prop_assert_eq!(trade.reserves.on(outcome.other()), other + net);
    prop_assert_eq!(trade.book, covered(pool.backing + net));
    prop_assert!(kept <= trade.book.backing && other + net <= trade.book.backing);

    Ok(Some(trade))
}

fn exit(pool: Pool, outcome: Outcome, shares_in: u128, fee_bps: u32) -> Result<Sell, MathError> {
    sell(pool.book(), pool.reserves, outcome, shares_in, fee_bps)
}

fn keeps_product(pool: Pool, outcome: Outcome, shares_in: u128, gross: u128) -> bool {
    let selected = pool.reserves.on(outcome) + shares_in;
    let other = pool.reserves.on(outcome.other());

    gross < selected && gross < other && (selected - gross) * (other - gross) >= pool.product()
}

fn best_gross(pool: Pool, outcome: Outcome, shares_in: u128) -> u128 {
    let mut feasible = 0;
    let mut infeasible =
        (pool.reserves.on(outcome) + shares_in).min(pool.reserves.on(outcome.other()));

    while infeasible - feasible > 1 {
        let middle = feasible + (infeasible - feasible) / 2;

        if keeps_product(pool, outcome, shares_in, middle) {
            feasible = middle;
        } else {
            infeasible = middle;
        }
    }

    feasible
}

fn check_sell(
    pool: Pool,
    outcome: Outcome,
    shares_in: u128,
    fee_bps: u32,
) -> Result<Option<Sell>, TestCaseError> {
    let result = exit(pool, outcome, shares_in, fee_bps);

    if shares_in > pool.backing - pool.reserves.on(outcome) {
        prop_assert_eq!(result, Err(MathError::InsufficientPosition));

        return Ok(None);
    }

    let gross = best_gross(pool, outcome, shares_in);

    if net_of(gross, fee_bps) == 0 {
        prop_assert_eq!(result, Err(MathError::DustTrade));

        return Ok(None);
    }

    let trade = result.map_err(|error| TestCaseError::fail(format!("{error:?}")))?;

    prop_assert_eq!(trade.gross, gross);
    prop_assert!(!keeps_product(pool, outcome, shares_in, gross + 1));
    prop_assert_eq!(trade.usdc_out, net_of(gross, fee_bps));
    prop_assert_eq!(trade.fee, gross - trade.usdc_out);
    prop_assert_eq!(
        trade.reserves.on(outcome),
        pool.reserves.on(outcome) + shares_in - gross
    );
    prop_assert_eq!(
        trade.reserves.on(outcome.other()),
        pool.reserves.on(outcome.other()) - gross
    );
    prop_assert_eq!(trade.book, covered(pool.backing - gross));

    Ok(Some(trade))
}

fn shares_of(outside: u128, pick: u128) -> u128 {
    1 + pick % (outside + 1)
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(5_000))]

    #[test]
    fn a_fee_is_the_smallest_whole_stroop_covering_its_rate(
        amount in size(),
        fee_bps in rate(),
    ) {
        let charged = BPS * fee(amount, fee_bps).unwrap();
        let exact = amount * u128::from(fee_bps);

        prop_assert!(charged >= exact);
        prop_assert!(charged < exact + BPS);
    }

    #[test]
    fn a_buy_takes_the_most_shares_the_reserve_product_allows(
        pool in pool(),
        outcome in outcome(),
        first in size(),
        second in size(),
        fee_bps in rate(),
    ) {
        let smaller = check_buy(pool, outcome, first.min(second), fee_bps)?;
        let larger = check_buy(pool, outcome, first.max(second), fee_bps)?;

        if let (Some(smaller), Some(larger)) = (smaller, larger) {
            prop_assert!(smaller.shares_out <= larger.shares_out);
        }
    }

    #[test]
    fn a_sell_pays_the_most_sets_the_reserve_product_allows(
        pool in pool(),
        outcome in outcome(),
        first in any::<u128>(),
        second in any::<u128>(),
        fee_bps in rate(),
    ) {
        let outside = pool.backing - pool.reserves.on(outcome);
        let (first, second) = (shares_of(outside, first), shares_of(outside, second));
        let smaller = check_sell(pool, outcome, first.min(second), fee_bps)?;
        let larger = check_sell(pool, outcome, first.max(second), fee_bps)?;

        if let (Some(smaller), Some(larger)) = (smaller, larger) {
            prop_assert!(smaller.usdc_out <= larger.usdc_out);
        }
    }

    #[test]
    fn selling_straight_after_buying_never_profits(
        pool in pool(),
        outcome in outcome(),
        usdc_in in size(),
        fee_bps in rate(),
    ) {
        if let Some(bought) = check_buy(pool, outcome, usdc_in, fee_bps)? {
            let after = Pool {
                backing: bought.book.backing,
                reserves: bought.reserves,
            };

            if let Some(sold) = check_sell(after, outcome, bought.shares_out, fee_bps)? {
                prop_assert!(sold.gross <= bought.net);
                prop_assert!(sold.usdc_out <= usdc_in);
            }
        }
    }
}

#[test]
fn every_small_sell_pays_the_largest_feasible_amount() {
    for backing in 1..=12_u128 {
        for yes in 1..=backing {
            for no in 1..=backing {
                let pool = Pool::new(backing, yes, no);

                for shares_in in 1..=backing - yes {
                    let best = (0..=backing)
                        .filter(|gross| keeps_product(pool, Outcome::Yes, shares_in, *gross))
                        .max()
                        .unwrap();
                    let expected = if best == 0 {
                        Err(MathError::DustTrade)
                    } else {
                        Ok(best)
                    };

                    assert_eq!(
                        exit(pool, Outcome::Yes, shares_in, 0).map(|trade| trade.gross),
                        expected,
                        "{pool:?} {shares_in}"
                    );
                }
            }
        }
    }
}

#[test]
fn sell_roots_are_exact_on_and_beside_perfect_squares() {
    for half in [4, MAX_SUPPLY / 8] {
        let cases = [
            ("a perfect square", 2 * half, 2 * half, 3 * half, half),
            ("one above a square", 1, half, 3 * half - 2, half - 1),
            ("one below a square", 1, half, 3 * half - 1, half - 1),
        ];

        for (case, yes, no, shares_in, gross) in cases {
            let pool = Pool::new(yes + shares_in, yes, no);

            assert_eq!(
                exit(pool, Outcome::Yes, shares_in, 0).map(|trade| trade.gross),
                Ok(gross),
                "{case} {half}"
            );
        }
    }
}

#[test]
fn a_buy_refuses_a_pool_that_does_not_cover_its_claims() {
    let sound = Pool::new(100, 100, 100);
    let cases = [
        ("an empty reserve", Pool::new(100, 0, 100)),
        ("a reserve above backing", Pool::new(100, 100, 101)),
        ("backing above the cap", Pool::new(MAX_SUPPLY + 1, 1, 1)),
    ];

    assert!(quote(sound, Outcome::Yes, 10, 200).is_ok());

    for (case, pool) in cases {
        assert_eq!(
            quote(pool, Outcome::Yes, 10, 200),
            Err(MathError::Invariant),
            "{case}"
        );
    }

    let mut uncovered = sound.book();

    uncovered.backing -= 1;

    assert_eq!(
        buy(uncovered, sound.reserves, Outcome::Yes, 10, 200),
        Err(MathError::Invariant)
    );
}
