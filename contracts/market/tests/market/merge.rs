use market::{MarketError, Merge, Position};
use soroban_sdk::testutils::{Events as _, Ledger as _};
use soroban_sdk::Event as _;

use crate::fixture::CUTOFF;
use crate::world::{outcome, Failure, World};

#[test]
fn merge_returns_exactly_the_sets_it_burns() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let bob = world.funded(2, 100);

    assert_eq!(world.split(&alice, 60), Ok(()));
    assert_eq!(world.split(&bob, 40), Ok(()));
    assert_eq!(world.merge(&alice, 25), Ok(()));

    let events = world.env.events().all().filter_by_contract(&world.market);
    let expected = Merge {
        owner: alice.address.clone(),
        amount: 25,
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.market)]
    );
    assert_eq!(
        world.client().position(&alice.address),
        Position { yes: 35, no: 35 }
    );
    assert_eq!(world.balance(&alice.address), 65);
    assert_eq!(world.merge(&alice, 35), Ok(()));
    assert_eq!(world.client().position(&alice.address), Position::default());
    assert_eq!(world.balance(&alice.address), 100);

    let state = world.client().state();

    assert_eq!((state.yes, state.no, state.backing), (140, 140, 140));
    assert_eq!(world.balance(&world.market), 140);
}

#[test]
fn a_refused_merge_changes_nothing() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let empty = world.funded(2, 100);

    assert_eq!(world.split(&alice, 10), Ok(()));

    let before = world.client().state();
    let insufficient = Failure::Market(MarketError::InsufficientPosition);

    assert_eq!(world.merge(&alice, 11), Err(insufficient));
    assert_eq!(world.merge(&empty, 1), Err(insufficient));
    assert_eq!(
        world.merge(&alice, 0),
        Err(Failure::Market(MarketError::InvalidAmount))
    );

    world.sign(&empty, world.merge_call(&alice.address, 10));

    assert_eq!(
        outcome(world.client().try_merge(&alice.address, &10)),
        Err(Failure::Host)
    );

    world.env.ledger().set_timestamp(CUTOFF);

    assert_eq!(
        world.merge(&alice, 10),
        Err(Failure::Market(MarketError::Closed))
    );
    assert_eq!(world.client().state(), before);
    assert_eq!(world.balance(&alice.address), 90);
}

#[test]
fn a_blocked_payout_keeps_the_sets_until_it_can_be_paid() {
    let world = World::new();
    let alice = world.funded(1, 100);

    let seeded = world.client().state();

    assert_eq!(world.split(&alice, 100), Ok(()));

    world.set_authorized(&alice.address, false);

    assert_eq!(world.merge(&alice, 100), Err(Failure::Contract(11)));
    assert_eq!(
        world.client().position(&alice.address),
        Position { yes: 100, no: 100 }
    );
    assert_eq!(world.client().state().backing, 200);
    assert_eq!(world.balance(&world.market), 200);

    world.set_authorized(&alice.address, true);

    assert_eq!(world.merge(&alice, 100), Ok(()));
    assert_eq!(world.client().state(), seeded);
    assert_eq!(world.balance(&alice.address), 100);
}
