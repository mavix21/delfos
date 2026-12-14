use market::{MarketError, Position, Split, State, MAX_SUPPLY};
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::{Events as _, Ledger as _};
use soroban_sdk::{Event as _, Val};

use crate::fixture::{CUTOFF, USDC_ISSUER, USDC_SAC};
use crate::world::{outcome, Failure, World, LIQUIDITY};

fn books(world: &World) -> (State, i128) {
    (world.client().state(), world.balance(&world.market))
}

fn filled(yes: u128) -> Position {
    Position { yes, no: yes }
}

#[test]
fn split_credits_complete_sets_for_exact_deposits() {
    let world = World::new();
    let alice = world.funded(1, 1_000);
    let bob = world.funded(2, 1_000);

    assert_eq!(world.split(&alice, 1), Ok(()));

    let events = world.env.events().all().filter_by_contract(&world.market);
    let expected = Split {
        owner: alice.address.clone(),
        amount: 1,
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.market)]
    );
    assert_eq!(world.split(&bob, 250), Ok(()));
    assert_eq!(world.split(&alice, 99), Ok(()));

    let state = world.client().state();

    assert_eq!((state.yes, state.no, state.backing), (450, 450, 450));
    assert_eq!(world.client().position(&alice.address), filled(100));
    assert_eq!(world.client().position(&bob.address), filled(250));
    assert_eq!(world.balance(&world.market), 450);
    assert_eq!(world.balance(&alice.address), 900);
    assert_eq!(world.balance(&bob.address), 750);
}

#[test]
fn donations_earn_nothing_and_stay_outside_the_books() {
    let world = World::new();
    let alice = world.funded(1, 1_000);

    world.donate(&alice, 40);

    assert_eq!(world.client().position(&alice.address), Position::default());
    assert_eq!(world.split(&alice, 10), Ok(()));
    assert_eq!(world.client().state().backing, 110);
    assert_eq!(world.balance(&world.market), 150);
}

#[derive(Clone, Copy, Debug)]
enum Refused {
    Negative,
    MostNegative,
    Zero,
    BeyondSupply,
    Largest,
    InsufficientCash,
}

#[test]
fn a_refused_split_changes_nothing() {
    let world = World::new();
    let alice = world.funded(1, 100);

    assert_eq!(world.split(&alice, 10), Ok(()));

    let before = books(&world);
    let cases = [
        (Refused::Negative, -1, invalid_amount()),
        (Refused::MostNegative, i128::MIN, invalid_amount()),
        (Refused::Zero, 0, invalid_amount()),
        (Refused::BeyondSupply, supply() + 1, supply_limit()),
        (Refused::Largest, i128::MAX, supply_limit()),
        (Refused::InsufficientCash, 91, Failure::Contract(10)),
    ];

    for (case, amount, failure) in cases {
        assert_eq!(world.split(&alice, amount), Err(failure), "{case:?}");
        assert_eq!(books(&world), before, "{case:?}");
        assert_eq!(world.balance(&alice.address), 90, "{case:?}");
        assert_eq!(
            world.client().position(&alice.address),
            filled(10),
            "{case:?}"
        );
    }
}

fn supply() -> i128 {
    i128::try_from(MAX_SUPPLY).unwrap()
}

fn invalid_amount() -> Failure {
    Failure::Market(MarketError::InvalidAmount)
}

fn supply_limit() -> Failure {
    Failure::Market(MarketError::SupplyLimit)
}

#[test]
fn headroom_is_shared_by_every_owner() {
    let world = World::new();
    let alice = world.funded(1, supply());
    let bob = world.funded(2, supply());

    assert_eq!(world.split(&alice, supply() - LIQUIDITY - 1), Ok(()));
    assert_eq!(world.split(&bob, 2), Err(supply_limit()));
    assert_eq!(world.split(&bob, 1), Ok(()));
    assert_eq!(world.split(&bob, 1), Err(supply_limit()));
    assert_eq!(world.client().state().backing, MAX_SUPPLY);
}

#[test]
fn a_deposit_that_would_overflow_the_custody_balance_is_refused() {
    let world = World::new();
    let alice = world.funded(1, 10);

    let before = world.client().state();

    world.mint(&world.market, i128::MAX - LIQUIDITY - 1);

    assert_eq!(
        world.split(&alice, 2),
        Err(Failure::Market(MarketError::Arithmetic))
    );
    assert_eq!(world.client().state(), before);
}

#[test]
fn a_custody_shortfall_refuses_split_and_merge_until_topped_up() {
    let world = World::new();
    let alice = world.funded(1, 100);

    assert_eq!(world.split(&alice, 50), Ok(()));

    world.claw_back(&world.market, 1);

    let shortfall = Err(Failure::Market(MarketError::Invariant));

    assert_eq!(world.split(&alice, 5), shortfall);
    assert_eq!(world.merge(&alice, 5), shortfall);
    assert_eq!(world.client().state().backing, 150);
    assert_eq!(world.client().position(&alice.address), filled(50));

    world.mint(&world.market, 1);

    assert_eq!(world.split(&alice, 5), Ok(()));
    assert_eq!(world.merge(&alice, 5), Ok(()));
    assert_eq!(world.client().state().backing, 150);
}

#[test]
fn split_closes_at_the_cutoff() {
    let world = World::new();
    let alice = world.funded(1, 100);

    world.env.ledger().set_timestamp(CUTOFF - 1);

    assert_eq!(world.split(&alice, 1), Ok(()));

    for now in [CUTOFF, CUTOFF + 1, u64::MAX] {
        world.env.ledger().set_timestamp(now);

        assert_eq!(
            world.split(&alice, 1),
            Err(Failure::Market(MarketError::Closed)),
            "{now}"
        );
    }

    assert_eq!(world.client().state().backing, 101);
}

#[test]
fn forbidden_owners_are_refused_before_any_signature() {
    let world = World::new();

    world.unsigned();

    for owner in [
        world.market.clone(),
        soroban_sdk::Address::from_str(&world.env, USDC_SAC),
        soroban_sdk::Address::from_str(&world.env, USDC_ISSUER),
    ] {
        let invalid = Err(Failure::Market(MarketError::InvalidOwner));

        assert_eq!(outcome(world.client().try_split(&owner, &1)), invalid);
        assert_eq!(outcome(world.client().try_merge(&owner, &1)), invalid);
    }
}

#[test]
fn split_refreshes_the_lifetime_of_the_entries_it_touches() {
    let world = World::new();
    let alice = world.funded(1, 100);

    assert_eq!(world.split(&alice, 1), Ok(()));

    let max_ttl = world
        .env
        .as_contract(&world.market, || world.env.storage().max_ttl());

    world.env.ledger().with_mut(|ledger| {
        ledger.sequence_number += max_ttl / 2 + 1;
    });

    assert_eq!(world.split(&alice, 1), Ok(()));

    world.env.as_contract(&world.market, || {
        let persistent = world.env.storage().persistent();
        let lifetimes: std::vec::Vec<u32> = persistent
            .all()
            .keys()
            .iter()
            .filter(|key| persistent.has(key))
            .map(|key: Val| persistent.get_ttl(&key))
            .collect();

        assert_eq!(world.env.storage().instance().get_ttl(), max_ttl);
        assert_eq!(lifetimes, std::vec![max_ttl]);
    });
}
