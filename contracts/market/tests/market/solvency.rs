use market::{Outcome, Resolution, MAX_FEE_BPS, MAX_SUPPLY};
use proptest::prelude::*;

use crate::fixture::{CUTOFF, FEE_BPS};
use crate::journal::Trace;
use crate::operation::{Deadline, Minimum, Operation, SellSize, OWNERS};
use crate::world::LIQUIDITY;

fn cap() -> i128 {
    i128::try_from(MAX_SUPPLY).unwrap()
}

fn amount() -> impl Strategy<Value = i128> {
    prop_oneof![
        8 => 1..=200_i128,
        2 => Just(1),
        1 => Just(cap() - 1),
        1 => Just(cap()),
        1 => Just(cap() + 1),
        1 => Just(0),
        1 => Just(-1),
        1 => Just(i128::MIN),
        1 => Just(i128::MAX),
    ]
}

fn stake() -> impl Strategy<Value = i128> {
    prop_oneof![
        8 => 2..=200_i128,
        3 => 200..=1_000_000_000_i128,
        1 => amount(),
    ]
}

fn outcome() -> impl Strategy<Value = Outcome> {
    prop_oneof![Just(Outcome::Yes), Just(Outcome::No)]
}

fn sell_size() -> impl Strategy<Value = SellSize> {
    prop_oneof![
        8 => (1..=1_000_u32).prop_map(SellSize::Held),
        1 => stake().prop_map(SellSize::Exact),
    ]
}

fn minimum() -> impl Strategy<Value = Minimum> {
    prop_oneof![
        8 => Just(Minimum::Loose),
        3 => Just(Minimum::Exact),
        2 => Just(Minimum::TooHigh),
        1 => Just(Minimum::Unusable(0)),
        1 => Just(Minimum::Unusable(i128::MIN)),
    ]
}

fn deadline() -> impl Strategy<Value = Deadline> {
    prop_oneof![
        12 => Just(Deadline::Live),
        1 => Just(Deadline::Now),
        1 => Just(Deadline::BeyondCutoff),
    ]
}

fn result() -> impl Strategy<Value = Resolution> {
    prop_oneof![
        Just(Resolution::Yes),
        Just(Resolution::No),
        Just(Resolution::Void),
    ]
}

fn operation() -> impl Strategy<Value = Operation> {
    let owner = || 0..OWNERS;

    prop_oneof![
        8 => (owner(), outcome(), stake(), minimum(), deadline()).prop_map(
            |(owner, outcome, size, minimum, deadline)| Operation::Buy {
                owner,
                outcome,
                size,
                minimum,
                deadline,
            }
        ),
        8 => (owner(), outcome(), sell_size(), minimum(), deadline()).prop_map(
            |(owner, outcome, size, minimum, deadline)| Operation::Sell {
                owner,
                outcome,
                size,
                minimum,
                deadline,
            }
        ),
        4 => (owner(), amount())
            .prop_map(|(owner, amount)| Operation::Split { owner, amount }),
        2 => (owner(), amount())
            .prop_map(|(owner, amount)| Operation::Merge { owner, amount }),
        1 => owner().prop_map(|owner| Operation::MergeAll { owner }),
        1 => (owner(), 1..=50_i128)
            .prop_map(|(owner, amount)| Operation::Donate { owner, amount }),
        1 => owner().prop_map(|owner| Operation::Redeem { owner }),
        1 => owner().prop_map(|owner| Operation::RedeemFor { owner }),
        1 => Just(Operation::RedeemPool),
        1 => amount().prop_map(|amount| Operation::Reseed { amount }),
        1 => result().prop_map(|result| Operation::Resolve { result }),
        1 => (1..=40_u64).prop_map(|seconds| Operation::Advance { seconds }),
    ]
}

fn claims() -> impl Strategy<Value = std::vec::Vec<Operation>> {
    let claims: std::vec::Vec<Operation> = (0..OWNERS)
        .map(|owner| Operation::RedeemFor { owner })
        .chain([Operation::RedeemPool])
        .collect();

    Just(claims).prop_shuffle()
}

fn opening(owner: usize) -> impl Strategy<Value = Operation> {
    (outcome(), 2..=200_i128).prop_map(move |(outcome, size)| Operation::Buy {
        owner,
        outcome,
        size,
        minimum: Minimum::Loose,
        deadline: Deadline::Live,
    })
}

fn trace() -> impl Strategy<Value = std::vec::Vec<Operation>> {
    let phase = |length| prop::collection::vec(operation(), length);
    let wait = prop_oneof![Just(CUTOFF - 1), Just(CUTOFF), Just(CUTOFF + 1),];

    (
        (opening(0), opening(1)),
        phase(1..24),
        wait,
        phase(0..4),
        result(),
        phase(0..8),
        claims(),
    )
        .prop_map(
            |(opening, trading, until, closing, result, after, claims)| {
                let mut trace = std::vec![opening.0, opening.1];

                trace.extend(trading);
                trace.push(Operation::Wait { until });
                trace.extend(closing);
                trace.push(Operation::Wait { until: CUTOFF });
                trace.push(Operation::Resolve { result });
                trace.extend(after);
                trace.extend(claims);
                trace.push(Operation::RedeemPool);

                trace
            },
        )
}

fn rate() -> impl Strategy<Value = u32> {
    prop_oneof![Just(0), Just(FEE_BPS), 1..=MAX_FEE_BPS]
}

fn liquidity() -> impl Strategy<Value = i128> {
    prop_oneof![
        3 => Just(LIQUIDITY),
        2 => 2..=1_000_i128,
        1 => Just(1_000_000_000_i128),
        1 => Just(cap() / 2),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(128))]

    #[test]
    fn every_prefix_reconciles_with_an_independent_journal(
        fee_bps in rate(),
        seed in liquidity(),
        operations in trace()
    ) {
        let mut trace = Trace::new(fee_bps, seed);

        for operation in operations {
            trace.apply(operation);
        }
    }
}

#[test]
fn odd_void_claims_and_fees_are_each_paid_once() {
    let mut trace = Trace::new(FEE_BPS, LIQUIDITY);

    trace.apply(Operation::Buy {
        owner: 0,
        outcome: Outcome::Yes,
        size: 10,
        minimum: Minimum::Exact,
        deadline: Deadline::Live,
    });

    let (owner, pool) = trace.claim_sums();

    assert_eq!((owner % 2, pool % 2), (1, 1));
    assert!(trace.accrued_fees() > 0);

    for operation in [
        Operation::Wait { until: CUTOFF },
        Operation::Resolve {
            result: Resolution::Void,
        },
        Operation::RedeemPool,
        Operation::RedeemPool,
        Operation::RedeemFor { owner: 0 },
        Operation::RedeemPool,
    ] {
        trace.apply(operation);
    }
}
