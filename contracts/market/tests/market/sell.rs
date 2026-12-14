use market::{MarketError, Outcome, Pool, Position, Reserves, Sold, State, MAX_SUPPLY};
use soroban_sdk::testutils::{Events as _, Ledger as _};
use soroban_sdk::{Address, Event as _};

use crate::fixture::{CUTOFF, NOW, USDC_ISSUER, USDC_SAC};
use crate::signing::Signer;
use crate::world::{Failure, Order, World};

fn refused(error: MarketError) -> Result<i128, Failure> {
    Err(Failure::Market(error))
}

fn books(world: &World, owner: &Signer) -> (State, Pool, Position, i128, i128) {
    (
        world.client().state(),
        world.client().pool(),
        world.client().position(&owner.address),
        world.balance(&world.market),
        world.balance(&owner.address),
    )
}

fn holding_yes() -> (World, Signer) {
    let world = World::new();
    let alice = world.funded(1, 10);

    assert_eq!(world.buy(&alice, Order::new(Outcome::Yes, 10)), Ok(17));

    (world, alice)
}

#[test]
fn a_sell_burns_the_gross_sets_and_pays_the_net_amount() {
    let (world, alice) = holding_yes();

    assert_eq!(world.sell(&alice, Order::new(Outcome::Yes, 10)), Ok(4));

    let events = world.env.events().all().filter_by_contract(&world.market);
    let expected = Sold {
        owner: alice.address.clone(),
        outcome: Outcome::Yes,
        shares_in: 10,
        gross: 5,
        fee: 1,
        usdc_out: 4,
        yes: 97,
        no: 104,
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.market)]
    );
    assert_eq!(
        world.client().pool(),
        Pool::Funded(Reserves {
            yes: 97,
            no: 104,
            fees: 2,
        })
    );
    assert_eq!(
        world.client().position(&alice.address),
        Position { yes: 7, no: 0 }
    );

    let state = world.client().state();

    assert_eq!((state.yes, state.no, state.backing), (104, 104, 104));
    assert_eq!(world.balance(&world.market), 106);
    assert_eq!(world.balance(&alice.address), 4);
    assert_eq!(world.sell(&alice, Order::new(Outcome::Yes, 7)), Ok(2));
    assert_eq!(world.client().position(&alice.address), Position::default());
}

#[derive(Clone, Copy, Debug)]
enum Forgery {
    Size,
    Outcome,
    Minimum,
    Deadline,
    OtherSigner,
}

#[test]
fn a_sell_needs_the_owner_signature_for_exactly_this_trade() {
    let (world, alice) = holding_yes();
    let bob = world.funded(2, 1);

    world.mint(&alice.address, 10);

    assert_eq!(world.split(&alice, 10), Ok(()));

    let order = Order::new(Outcome::Yes, 10);
    let before = books(&world, &alice);

    for forgery in [
        Forgery::Size,
        Forgery::Outcome,
        Forgery::Minimum,
        Forgery::Deadline,
        Forgery::OtherSigner,
    ] {
        let signed = match forgery {
            Forgery::Size => Order { size: 9, ..order },
            Forgery::Outcome => Order {
                side: Outcome::No,
                ..order
            },
            Forgery::Minimum => Order {
                min_out: 2,
                ..order
            },
            Forgery::Deadline => Order {
                expires_at: CUTOFF - 1,
                ..order
            },
            Forgery::OtherSigner => order,
        };
        let authorized = world.sell_call(&alice.address, signed);

        match forgery {
            Forgery::OtherSigner => world.impersonate(&bob, &alice.address, authorized),
            _ => world.sign(&alice, authorized),
        }

        assert_eq!(
            world.submit_sell(&alice.address, order),
            Err(Failure::Host),
            "{forgery:?}"
        );
        assert_eq!(books(&world, &alice), before, "{forgery:?}");
    }

    let entry = world.entry(&alice, world.sell_call(&alice.address, order));

    world.env.set_auths(std::slice::from_ref(&entry));

    assert!(world.submit_sell(&alice.address, order).is_ok());

    world.env.set_auths(&[entry]);

    assert_eq!(world.submit_sell(&alice.address, order), Err(Failure::Host));
}

#[test]
fn a_refused_sell_changes_nothing() {
    let (world, alice) = holding_yes();
    let bob = world.funded(2, 50);

    assert_eq!(world.split(&bob, 50), Ok(()));
    let order = Order::new(Outcome::Yes, 10);
    let over = i128::try_from(MAX_SUPPLY).unwrap() + 1;
    let before = books(&world, &alice);
    let cases = [
        (
            Order { size: 0, ..order },
            refused(MarketError::InvalidAmount),
        ),
        (
            Order {
                min_out: 0,
                ..order
            },
            refused(MarketError::InvalidAmount),
        ),
        (
            Order {
                expires_at: CUTOFF + 1,
                ..order
            },
            refused(MarketError::InvalidExpiry),
        ),
        (
            Order {
                expires_at: NOW,
                ..order
            },
            refused(MarketError::ExpiredQuote),
        ),
        (
            Order {
                size: over,
                ..order
            },
            refused(MarketError::SupplyLimit),
        ),
        (
            Order { size: 18, ..order },
            refused(MarketError::InsufficientPosition),
        ),
        (
            Order {
                side: Outcome::No,
                ..order
            },
            refused(MarketError::InsufficientPosition),
        ),
        (Order { size: 1, ..order }, refused(MarketError::DustTrade)),
        (
            Order {
                min_out: 5,
                ..order
            },
            refused(MarketError::Slippage),
        ),
    ];

    for (case, expected) in cases {
        assert_eq!(world.sell(&alice, case), expected, "{case:?}");
        assert_eq!(books(&world, &alice), before, "{case:?}");
    }

    world.set_authorized(&alice.address, false);

    let blocked = books(&world, &alice);

    assert_eq!(world.sell(&alice, order), Err(Failure::Contract(11)));
    assert_eq!(books(&world, &alice), blocked);
    assert_eq!(
        world
            .env
            .events()
            .all()
            .filter_by_contract(&world.market)
            .events(),
        []
    );

    world.set_authorized(&alice.address, true);
    world.claw_back(&world.market, 1);

    assert_eq!(world.sell(&alice, order), refused(MarketError::Invariant));

    world.mint(&world.market, 1);

    assert_eq!(
        world.sell(
            &alice,
            Order {
                min_out: 4,
                ..order
            }
        ),
        Ok(4)
    );
}

#[test]
fn a_sell_checks_the_owner_the_market_and_the_pool_first() {
    let world = World::unseeded();
    let alice = world.funded(1, 100);
    let order = Order {
        size: 0,
        ..Order::new(Outcome::Yes, 10)
    };

    for owner in [
        world.market.clone(),
        Address::from_str(&world.env, USDC_SAC),
        Address::from_str(&world.env, USDC_ISSUER),
    ] {
        world.unsigned();

        assert_eq!(
            world.submit_sell(&owner, order),
            refused(MarketError::InvalidOwner)
        );
    }

    assert_eq!(world.sell(&alice, order), refused(MarketError::Unseeded));

    world.env.ledger().set_timestamp(CUTOFF);

    assert_eq!(world.sell(&alice, order), refused(MarketError::Closed));
}

#[test]
fn a_signed_sell_fills_live_only_within_its_minimum() {
    let world = World::new();
    let alice = world.funded(1, 10);
    let bob = world.funded(2, 90);

    assert_eq!(world.buy(&alice, Order::new(Outcome::Yes, 10)), Ok(17));
    world.unsigned();

    let quoted = world.client().quote_sell(&Outcome::Yes, &17);
    let exact = Order {
        min_out: i128::try_from(quoted.usdc_out).unwrap(),
        expires_at: quoted.expires_at,
        ..Order::new(Outcome::Yes, 17)
    };
    let signed_exact = world.entry(&alice, world.sell_call(&alice.address, exact));

    assert!(world.buy(&bob, Order::new(Outcome::No, 30)).is_ok());

    world.env.set_auths(&[signed_exact]);

    assert_eq!(
        world.submit_sell(&alice.address, exact),
        refused(MarketError::Slippage)
    );

    assert!(world.buy(&bob, Order::new(Outcome::Yes, 60)).is_ok());
    world.unsigned();

    let live = i128::try_from(world.client().quote_sell(&Outcome::Yes, &17).usdc_out).unwrap();

    assert!(live > exact.min_out);
    assert_eq!(world.sell(&alice, exact), Ok(live));
}
