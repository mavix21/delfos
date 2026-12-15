use soroban_sdk::testutils::Ledger as _;

use factory::FactoryError;

use crate::world::{World, SEED, START};

#[test]
fn a_listing_survives_archival() {
    let world = World::new();
    let market = world.listed(START);
    let max_ttl = world.env.storage().max_ttl();

    world
        .env
        .ledger()
        .set_sequence_number(world.env.ledger().sequence() + max_ttl + 1);

    assert!(world.client().is_market(&market));
    assert_eq!(world.client().market_at(&START), Some(market.clone()));
    assert_eq!(world.client().listing(&market).start, START);
    assert_eq!(
        world.list(START, SEED),
        Err(FactoryError::AlreadyListed.into())
    );
}
