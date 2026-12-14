use market::{Resolution, MAX_SUPPLY};
use proptest::prelude::*;

use crate::fixture::CUTOFF;
use crate::journal::{Operation, Trace, OWNERS};

fn amount() -> impl Strategy<Value = i128> {
    let cap = i128::try_from(MAX_SUPPLY).unwrap();

    prop_oneof![
        8 => 1..=200_i128,
        2 => Just(1),
        1 => Just(cap - 1),
        1 => Just(cap),
        1 => Just(cap + 1),
        1 => Just(0),
        1 => Just(-1),
        1 => Just(i128::MIN),
        1 => Just(i128::MAX),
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
        8 => (owner(), amount())
            .prop_map(|(owner, amount)| Operation::Split { owner, amount }),
        3 => (owner(), amount())
            .prop_map(|(owner, amount)| Operation::Merge { owner, amount }),
        1 => owner().prop_map(|owner| Operation::MergeAll { owner }),
        1 => (owner(), 1..=50_i128)
            .prop_map(|(owner, amount)| Operation::Donate { owner, amount }),
        1 => owner().prop_map(|owner| Operation::Redeem { owner }),
        1 => owner().prop_map(|owner| Operation::RedeemFor { owner }),
        1 => result().prop_map(|result| Operation::Resolve { result }),
    ]
}

fn trace() -> impl Strategy<Value = std::vec::Vec<Operation>> {
    let phase = |length| prop::collection::vec(operation(), length);
    let wait = prop_oneof![Just(CUTOFF - 1), Just(CUTOFF), Just(CUTOFF + 1),];

    (phase(1..12), wait, phase(0..4), result(), phase(0..10)).prop_map(
        |(mut trace, until, closing, result, after)| {
            trace.push(Operation::Wait { until });
            trace.extend(closing);
            trace.push(Operation::Wait { until: CUTOFF });
            trace.push(Operation::Resolve { result });
            trace.extend(after);
            trace.extend((0..OWNERS).map(|owner| Operation::RedeemFor { owner }));

            trace
        },
    )
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(96))]

    #[test]
    fn every_prefix_reconciles_with_an_independent_journal(
        operations in trace()
    ) {
        let mut trace = Trace::new();

        for operation in operations {
            trace.apply(operation);
        }
    }
}
