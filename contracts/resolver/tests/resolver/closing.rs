use market::{Finality, Outcome, Pool};
use resolver::market::Resolution;
use resolver::{Reason, ResolverError};

use crate::world::{refused, World, END, SEED, START};

const OPENING_RAW: i128 = 10_000_000_000_000_000;

fn recorded(result: market::Resolution) -> Resolution {
    match result {
        market::Resolution::Yes => Resolution::Yes,
        market::Resolution::No => Resolution::No,
        market::Resolution::Void => Resolution::Void,
    }
}

#[test]
fn a_round_resolves_by_how_its_closing_price_compares() {
    for (case, closing, result, reason) in [
        (
            "one raw unit higher",
            OPENING_RAW + 1,
            Resolution::Yes,
            Reason::Higher,
        ),
        ("tie", OPENING_RAW, Resolution::No, Reason::NotHigher),
        (
            "one raw unit lower",
            OPENING_RAW - 1,
            Resolution::No,
            Reason::NotHigher,
        ),
    ] {
        let world = World::new();
        let market = world.listed_round(1, START);
        let trader = world.trader(1, 1_000);

        world.buy(&market, &trader, Outcome::Yes, 1_000);
        world.closes_at(END, 10_000);
        world.feeds.primary(END, closing, END);

        let before = world.market(&market).state();
        let pool = world.market(&market).pool();
        let held = world.balance(&market);

        world.at(END - 1);

        assert_eq!(
            world.resolve(&market),
            Err(Some(ResolverError::TooEarly)),
            "{case}"
        );

        world.at(END);
        world.redstone(20_000_000_000, (END - 301) * 1_000);
        world.chainlink(200_000_000_000_000_000_000, END - 301);

        assert_eq!(world.resolve(&market), Ok(result), "{case}");

        world.assert_finalized(&market, result, reason);

        let after = world.market(&market).state();

        assert_eq!(
            match after.finality {
                Finality::Final(result) => Some(recorded(result)),
                Finality::Open => None,
            },
            Some(result),
            "{case}"
        );
        assert_eq!(
            (after.yes, after.no, after.backing),
            (before.yes, before.no, before.backing),
            "{case}"
        );
        assert_eq!(world.market(&market).pool(), pool, "{case}");
        assert_eq!(world.balance(&market), held, "{case}");
        assert_eq!(
            world.resolve(&market),
            Err(Some(ResolverError::AlreadyFinal)),
            "{case}"
        );
    }
}

#[test]
fn a_divergent_close_voids_and_pays_half_of_each_position_apart_from_fees() {
    let world = World::new();
    let market = world.listed_round(1, START);
    let trader = world.trader(1, 1_000_000);

    let bought = world.buy(&market, &trader, Outcome::Yes, 1_000_000);

    world.closes_at(END, 20_000);

    assert_eq!(world.resolve(&market), Ok(Resolution::Void));
    world.assert_finalized(&market, Resolution::Void, Reason::Divergence);

    let Pool::Funded(reserves) = world.market(&market).pool() else {
        panic!("a funded pool");
    };
    let held = world.balance(&market);
    let half = |shares: u128| i128::try_from(shares / 2).expect("fits");

    assert_eq!(reserves.fees, 20_000);
    assert_eq!(
        world.market(&market).redeem_for(&trader.address),
        half(bought)
    );
    assert_eq!(
        world.market(&market).redeem_pool(),
        half(reserves.yes + reserves.no) + 20_000
    );
    assert_eq!(
        world.balance(&market),
        held - half(bought) - half(reserves.yes + reserves.no) - 20_000
    );
    assert_eq!(world.balance(&trader.address), half(bought));
}

#[test]
fn adjacent_rounds_share_one_vetoed_fixing() {
    let world = World::new();
    let market = world.listed_round(1, START);

    world.closes_at(END, 10_000);
    world.redstone(20_000_000_000, END * 1_000);
    world.fix(END);
    world.mint(&world.provider.address, SEED);

    assert_eq!(
        world.list(2, &world.listing(END)),
        Err(soroban_sdk::Error::from_contract_error(
            ResolverError::DivergentOpening as u32
        ))
    );
    assert_eq!(world.resolve(&market), Ok(Resolution::Void));
    assert_eq!(
        refused(world.client().try_round(&world.predicted_market(2))),
        Some(ResolverError::Unbound)
    );
}

#[test]
fn only_a_bound_market_can_be_resolved() {
    let world = World::new();

    assert_eq!(
        world.resolve(&world.usdc),
        Err(Some(ResolverError::Unbound))
    );
}
