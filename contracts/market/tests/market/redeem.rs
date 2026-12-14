use market::{MarketError, Position, Redeemed, Resolution, State};
use soroban_sdk::testutils::storage::Instance as _;
use soroban_sdk::testutils::{Events as _, Ledger as _};
use soroban_sdk::{Address, Event as _, IntoVal};

use crate::fixture::{CUTOFF, USDC_ISSUER, USDC_SAC};
use crate::signing::Signer;
use crate::world::{outcome, Failure, World};

fn voided(deposits: &[i128]) -> (World, std::vec::Vec<Signer>) {
    let world = World::new();
    let owners: std::vec::Vec<Signer> = (1..)
        .zip(deposits)
        .map(|(seed, deposit)| {
            let owner = world.funded(seed, *deposit);

            assert_eq!(world.split(&owner, *deposit), Ok(()));

            owner
        })
        .collect();

    world.env.ledger().set_timestamp(CUTOFF);
    world.unsigned();
    world.client().resolve(&Resolution::Void);

    (world, owners)
}

fn redeem(world: &World, owner: &Signer) -> Result<i128, Failure> {
    let args = (owner.address.clone(),).into_val(&world.env);

    world.sign(
        owner,
        world.call(&world.market, "redeem", args, std::vec![]),
    );

    outcome(world.client().try_redeem(&owner.address))
}

fn redeem_for(world: &World, owner: &Address) -> Result<i128, Failure> {
    world.unsigned();

    outcome(world.client().try_redeem_for(owner))
}

fn empty() -> Failure {
    Failure::Market(MarketError::EmptyPosition)
}

#[test]
fn both_routes_pay_the_owner_and_burn_the_whole_position() {
    let (world, owners) = voided(&[30, 70]);
    let [alice, bob] = owners.as_slice() else {
        panic!("two owners")
    };

    world.env.ledger().set_timestamp(u64::MAX);

    assert_eq!(redeem_for(&world, &bob.address), Ok(70));

    let events = world.env.events().all().filter_by_contract(&world.market);
    let expected = Redeemed {
        owner: bob.address.clone(),
        yes: 70,
        no: 70,
        result: Resolution::Void,
        paid: 70,
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.market)]
    );
    assert_eq!(redeem(&world, alice), Ok(30));
    assert_eq!(world.balance(&alice.address), 30);
    assert_eq!(world.balance(&bob.address), 70);
    assert_eq!(world.balance(&world.market), 0);
    assert_eq!(world.client().position(&bob.address), Position::default());

    let state = world.client().state();

    assert_eq!((state.yes, state.no, state.backing), (0, 0, 0));
}

#[test]
fn a_position_is_claimed_once_by_whichever_route_comes_first() {
    let (world, owners) = voided(&[30, 70]);
    let [alice, bob] = owners.as_slice() else {
        panic!("two owners")
    };

    assert_eq!(redeem(&world, alice), Ok(30));
    assert_eq!(redeem_for(&world, &alice.address), Err(empty()));
    assert_eq!(redeem_for(&world, &bob.address), Ok(70));
    assert_eq!(redeem(&world, bob), Err(empty()));
    assert_eq!(world.balance(&alice.address), 30);
    assert_eq!(world.balance(&bob.address), 70);
}

#[test]
fn redemption_waits_for_a_result_and_the_owner_route_for_the_owner() {
    let world = World::new();
    let alice = world.funded(1, 10);
    let bob = world.funded(2, 10);

    assert_eq!(world.split(&alice, 10), Ok(()));
    assert_eq!(
        redeem(&world, &alice),
        Err(Failure::Market(MarketError::Unresolved))
    );
    assert_eq!(
        redeem_for(&world, &alice.address),
        Err(Failure::Market(MarketError::Unresolved))
    );

    world.env.ledger().set_timestamp(CUTOFF);
    world.unsigned();
    world.client().resolve(&Resolution::Void);

    let args = (alice.address.clone(),).into_val(&world.env);

    world.sign(&bob, world.call(&world.market, "redeem", args, std::vec![]));

    assert_eq!(
        outcome(world.client().try_redeem(&alice.address)),
        Err(Failure::Host)
    );
    assert_eq!(redeem_for(&world, &bob.address), Err(empty()));
    assert_eq!(
        world.client().position(&alice.address),
        Position { yes: 10, no: 10 }
    );

    for owner in [
        world.market.clone(),
        Address::from_str(&world.env, USDC_SAC),
        Address::from_str(&world.env, USDC_ISSUER),
    ] {
        let invalid = Err(Failure::Market(MarketError::InvalidOwner));

        world.unsigned();

        assert_eq!(outcome(world.client().try_redeem(&owner)), invalid);
        assert_eq!(redeem_for(&world, &owner), invalid);
    }
}

#[test]
fn a_blocked_payout_keeps_the_claim_until_it_can_be_paid() {
    let (world, owners) = voided(&[30, 70]);
    let [alice, bob] = owners.as_slice() else {
        panic!("two owners")
    };

    world.set_authorized(&alice.address, false);

    assert_eq!(
        redeem_for(&world, &alice.address),
        Err(Failure::Contract(11))
    );
    assert_eq!(
        world.client().position(&alice.address),
        Position { yes: 30, no: 30 }
    );
    assert_eq!(world.client().state().backing, 100);
    assert_eq!(redeem_for(&world, &bob.address), Ok(70));

    world.set_authorized(&alice.address, true);

    assert_eq!(redeem_for(&world, &alice.address), Ok(30));
}

#[test]
fn a_custody_shortfall_keeps_every_claim_until_topped_up() {
    let (world, owners) = voided(&[30, 70]);
    let [alice, _] = owners.as_slice() else {
        panic!("two owners")
    };

    world.claw_back(&world.market, 1);

    assert_eq!(
        redeem_for(&world, &alice.address),
        Err(Failure::Market(MarketError::Invariant))
    );
    assert_eq!(
        world.client().position(&alice.address),
        Position { yes: 30, no: 30 }
    );

    world.mint(&world.market, 1);

    assert_eq!(redeem_for(&world, &alice.address), Ok(30));
    assert_eq!(
        world.client().state(),
        State {
            yes: 70,
            no: 70,
            backing: 70,
            finality: market::Finality::Final(Resolution::Void),
        }
    );
}

#[test]
fn redemption_refreshes_the_market_lifetime() {
    let (world, owners) = voided(&[30, 70]);
    let [alice, _] = owners.as_slice() else {
        panic!("two owners")
    };
    let max_ttl = world
        .env
        .as_contract(&world.market, || world.env.storage().max_ttl());

    world.env.ledger().with_mut(|ledger| {
        ledger.sequence_number += max_ttl / 2 + 1;
    });

    assert_eq!(redeem_for(&world, &alice.address), Ok(30));

    world.env.as_contract(&world.market, || {
        assert_eq!(world.env.storage().instance().get_ttl(), max_ttl);
    });
}
