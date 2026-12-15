use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::Val;

use factory::FactoryError;

use crate::world::{World, SEED, START};

#[test]
fn a_listing_renews_the_registry_and_survives_archival() {
    let world = World::new();
    let market = world.listed(START);
    let max_ttl = world.env.storage().max_ttl();

    world.env.as_contract(&world.factory, || {
        let persistent = world.env.storage().persistent();
        let lifetimes: std::vec::Vec<u32> = persistent
            .all()
            .keys()
            .iter()
            .filter(|key| persistent.has(key))
            .map(|key: Val| persistent.get_ttl(&key))
            .collect();

        assert_eq!(lifetimes, std::vec![max_ttl; 3]);
        assert_eq!(world.env.storage().instance().get_ttl(), max_ttl);
    });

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
