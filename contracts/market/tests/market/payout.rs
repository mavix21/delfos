use market::math::{covers_final_claims, redeem, Book, MathError, Resolution, Shares, MAX_SUPPLY};
use proptest::prelude::*;

fn partition(total: u128, cuts: &[u128]) -> std::vec::Vec<u128> {
    let mut points: std::vec::Vec<u128> = cuts
        .iter()
        .map(|cut| cut % (total + 1))
        .chain([0, total])
        .collect();

    points.sort_unstable();
    points.windows(2).map(|pair| pair[1] - pair[0]).collect()
}

fn totals() -> impl Strategy<Value = u128> {
    prop_oneof![
        1..=64_u128,
        1..=MAX_SUPPLY,
        Just(MAX_SUPPLY - 1),
        Just(MAX_SUPPLY),
    ]
}

fn holders() -> impl Strategy<Value = (u128, std::vec::Vec<Shares>)> {
    (totals(), 1..8_usize)
        .prop_flat_map(|(total, owners)| {
            let cuts = prop::collection::vec(any::<u128>(), owners - 1);

            (Just(total), cuts.clone(), cuts)
        })
        .prop_flat_map(|(total, yes_cuts, no_cuts)| {
            let holdings: std::vec::Vec<Shares> = partition(total, &yes_cuts)
                .into_iter()
                .zip(partition(total, &no_cuts))
                .map(|(yes, no)| Shares { yes, no })
                .collect();

            (Just(total), Just(holdings).prop_shuffle())
        })
}

fn check(total: u128, holdings: &[Shares], resolution: Resolution) {
    let mut book = Book {
        supply: Shares {
            yes: total,
            no: total,
        },
        backing: total,
    };
    let mut paid_out = 0;
    let mut odd_owners = 0;

    for holding in holdings {
        if *holding == Shares::default() {
            assert_eq!(
                redeem(book, *holding, resolution),
                Err(MathError::EmptyPosition)
            );

            continue;
        }

        let (next, paid) = redeem(book, *holding, resolution).unwrap();
        let (entitled, won) = match resolution {
            Resolution::Yes => (2 * holding.yes, 2 * paid),
            Resolution::No => (2 * holding.no, 2 * paid),
            Resolution::Void => (holding.yes + holding.no, 2 * paid),
        };

        assert!(won <= entitled && entitled - won < 2);
        assert!(covers_final_claims(next, resolution));

        odd_owners += (holding.yes + holding.no) % 2;
        paid_out += paid;
        book = next;
    }

    let reserved = match resolution {
        Resolution::Yes | Resolution::No => 0,
        Resolution::Void => odd_owners / 2,
    };

    assert_eq!(book.supply, Shares::default());
    assert_eq!(book.backing, reserved);
    assert_eq!(paid_out + book.backing, total);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2_000))]

    #[test]
    fn every_resolution_and_order_pays_within_the_deposits(
        (total, holdings) in holders()
    ) {
        for resolution in [Resolution::Yes, Resolution::No, Resolution::Void] {
            check(total, &holdings, resolution);
        }
    }
}
