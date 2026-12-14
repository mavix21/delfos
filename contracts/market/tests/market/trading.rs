use market::{BuyQuote, MarketError, Outcome, SellQuote, MAX_SUPPLY};
use soroban_sdk::testutils::{Events as _, Ledger as _};

use crate::fixture::{CUTOFF, NOW};
use crate::world::{decoded, Failure, World};

fn quoted_buy(world: &World, outcome: Outcome, usdc_in: i128) -> Result<BuyQuote, Failure> {
    world.unsigned();

    decoded(world.client().try_quote_buy(&outcome, &usdc_in))
}

fn quoted_sell(world: &World, outcome: Outcome, shares_in: i128) -> Result<SellQuote, Failure> {
    world.unsigned();

    decoded(world.client().try_quote_sell(&outcome, &shares_in))
}

fn refused<T>(error: MarketError) -> Result<T, Failure> {
    Err(Failure::Market(error))
}

#[test]
fn a_buy_quote_prices_live_reserves_without_changing_them() {
    let world = World::new();
    let before = (world.client().state(), world.client().pool());

    world.claw_back(&world.market, 1);

    assert_eq!(
        quoted_buy(&world, Outcome::Yes, 10),
        Ok(BuyQuote {
            fee: 1,
            net: 9,
            shares_out: 17,
            expires_at: NOW + 30,
        })
    );
    assert_eq!(world.env.events().all().events(), []);
    assert_eq!((world.client().state(), world.client().pool()), before);
    assert_eq!(world.balance(&world.market), 99);
}

#[test]
fn a_sell_quote_needs_shares_outstanding_outside_the_pool() {
    let world = World::new();
    let alice = world.funded(1, 17);

    assert_eq!(
        quoted_sell(&world, Outcome::No, 1),
        refused(MarketError::InsufficientPosition)
    );
    assert_eq!(world.split(&alice, 17), Ok(()));
    assert_eq!(
        quoted_sell(&world, Outcome::No, 17),
        Ok(SellQuote {
            gross: 8,
            fee: 1,
            usdc_out: 7,
            expires_at: NOW + 30,
        })
    );
    assert_eq!(
        quoted_sell(&world, Outcome::No, 18),
        refused(MarketError::InsufficientPosition)
    );
}

#[test]
fn a_quote_never_outlives_trading() {
    let world = World::new();

    for (now, expires_at) in [(CUTOFF - 31, CUTOFF - 1), (CUTOFF - 1, CUTOFF)] {
        world.env.ledger().set_timestamp(now);

        assert_eq!(
            quoted_buy(&world, Outcome::No, 10).map(|quote| quote.expires_at),
            Ok(expires_at)
        );
    }

    world.env.ledger().set_timestamp(CUTOFF);

    assert_eq!(
        quoted_buy(&world, Outcome::No, 10),
        refused(MarketError::Closed)
    );
    assert_eq!(
        quoted_sell(&world, Outcome::No, 10),
        refused(MarketError::Closed)
    );
}

#[test]
fn quotes_refuse_unusable_sizes_and_empty_pools() {
    let world = World::new();
    let over = i128::try_from(MAX_SUPPLY).unwrap() + 1;

    for (size, error) in [
        (0, MarketError::InvalidAmount),
        (-1, MarketError::InvalidAmount),
        (1, MarketError::DustTrade),
        (over, MarketError::SupplyLimit),
    ] {
        assert_eq!(
            quoted_buy(&world, Outcome::Yes, size),
            refused(error),
            "{size}"
        );
    }

    assert!(quoted_buy(&world, Outcome::Yes, over - 1).is_ok());
    assert_eq!(
        quoted_sell(&world, Outcome::Yes, over),
        refused(MarketError::SupplyLimit)
    );
    assert_eq!(
        quoted_sell(&world, Outcome::Yes, over - 1),
        refused(MarketError::InsufficientPosition)
    );

    for size in [0, -1] {
        assert_eq!(
            quoted_sell(&world, Outcome::Yes, size),
            refused(MarketError::InvalidAmount),
            "{size}"
        );
    }

    let empty = World::unseeded();

    assert_eq!(
        quoted_buy(&empty, Outcome::Yes, 0),
        refused(MarketError::Unseeded)
    );
    assert_eq!(
        quoted_sell(&empty, Outcome::Yes, 1),
        refused(MarketError::Unseeded)
    );

    empty.env.ledger().set_timestamp(CUTOFF);

    assert_eq!(
        quoted_buy(&empty, Outcome::Yes, 10),
        refused(MarketError::Closed)
    );
}
