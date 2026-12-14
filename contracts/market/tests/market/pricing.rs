use market::math::{buy, fee, Book, Buy, MathError, Outcome, Shares, BPS, MAX_SUPPLY};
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

fn quote(pool: Pool, side: Outcome, usdc_in: u128, fee_bps: u32) -> Result<Buy, MathError> {
    buy(pool.book(), pool.reserves, side, usdc_in, fee_bps)
}

fn check_buy(
    pool: Pool,
    side: Outcome,
    usdc_in: u128,
    fee_bps: u32,
) -> Result<Option<Buy>, TestCaseError> {
    let net = net_of(usdc_in, fee_bps);
    let result = quote(pool, side, usdc_in, fee_bps);

    if net == 0 {
        prop_assert_eq!(result, Err(MathError::DustTrade));

        return Ok(None);
    }

    if net > MAX_SUPPLY - pool.backing {
        prop_assert_eq!(result, Err(MathError::SupplyLimit));

        return Ok(None);
    }

    let trade = result.map_err(|error| TestCaseError::fail(format!("{error:?}")))?;
    let selected = pool.reserves.on(side);
    let other = pool.reserves.on(side.other());
    let kept = selected + net - trade.shares_out;

    prop_assert_eq!(trade.net, net);
    prop_assert_eq!(trade.fee, usdc_in - net);
    prop_assert!(trade.shares_out > 0);
    prop_assert!(kept >= 1);
    prop_assert!(kept * (other + net) >= pool.product());
    prop_assert!((kept - 1) * (other + net) < pool.product());
    prop_assert_eq!(trade.reserves.on(side), kept);
    prop_assert_eq!(trade.reserves.on(side.other()), other + net);
    prop_assert_eq!(trade.book, Pool::new(pool.backing + net, 0, 0).book());
    prop_assert!(kept <= trade.book.backing && other + net <= trade.book.backing);

    Ok(Some(trade))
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
        side in outcome(),
        first in size(),
        second in size(),
        fee_bps in rate(),
    ) {
        let smaller = check_buy(pool, side, first.min(second), fee_bps)?;
        let larger = check_buy(pool, side, first.max(second), fee_bps)?;

        if let (Some(smaller), Some(larger)) = (smaller, larger) {
            prop_assert!(smaller.shares_out <= larger.shares_out);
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
