use market::{MarketError, Resolution};
use soroban_sdk::testutils::Ledger as _;

use crate::fixture::CUTOFF;
use crate::world::{outcome, Failure, World};

#[test]
fn an_archived_position_is_restored_and_redeemed_once() {
    let world = World::new();
    let alice = world.funded(1, 100);

    assert_eq!(world.split(&alice, 40), Ok(()));

    world.env.ledger().set_timestamp(CUTOFF);
    world.unsigned();
    world.client().resolve(&Resolution::Void);

    let max_ttl = world
        .env
        .as_contract(&world.market, || world.env.storage().max_ttl());

    world.env.ledger().with_mut(|ledger| {
        ledger.sequence_number += max_ttl + 1;
    });

    assert_eq!(
        outcome(world.client().try_redeem_for(&alice.address)),
        Ok(40)
    );

    let resources = world.env.cost_estimate().resources();

    assert!(resources.disk_read_entries > 0);
    assert_eq!(
        outcome(world.client().try_redeem_for(&alice.address)),
        Err(Failure::Market(MarketError::EmptyPosition))
    );
    assert_eq!(world.balance(&alice.address), 100);
}
