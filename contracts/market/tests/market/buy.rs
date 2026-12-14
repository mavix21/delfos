use market::{Bought, MarketError, Outcome, Pool, Position, Reserves, MAX_SUPPLY};
use soroban_sdk::testutils::{Events as _, Ledger as _};
use soroban_sdk::{Address, Event as _};

use crate::fixture::{register_market, CUTOFF, FEE_BPS, NOW, USDC_ISSUER, USDC_SAC};
use crate::signing::Signer;
use crate::world::{outcome, Failure, Order, World};

fn refused(error: MarketError) -> Result<u128, Failure> {
    Err(Failure::Market(error))
}

fn books(world: &World, owner: &Signer) -> (market::State, Pool, Position, i128, i128) {
    (
        world.client().state(),
        world.client().pool(),
        world.client().position(&owner.address),
        world.balance(&world.market),
        world.balance(&owner.address),
    )
}

fn pool(yes: u128, no: u128, fees: u128) -> Pool {
    Pool::Funded(Reserves { yes, no, fees })
}

#[test]
fn a_buy_collects_the_gross_amount_and_credits_shares() {
    let world = World::new();
    let alice = world.funded(1, 100);

    assert_eq!(world.buy(&alice, Order::new(Outcome::Yes, 10)), Ok(17));

    let events = world.env.events().all().filter_by_contract(&world.market);
    let expected = Bought {
        owner: alice.address.clone(),
        outcome: Outcome::Yes,
        usdc_in: 10,
        fee: 1,
        net: 9,
        shares_out: 17,
        yes: 92,
        no: 109,
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.market)]
    );
    assert_eq!(world.client().pool(), pool(92, 109, 1));
    assert_eq!(
        world.client().position(&alice.address),
        Position { yes: 17, no: 0 }
    );

    let state = world.client().state();

    assert_eq!((state.yes, state.no, state.backing), (109, 109, 109));
    assert_eq!(world.balance(&world.market), 110);
    assert_eq!(world.balance(&alice.address), 90);
}

#[test]
fn quotes_after_a_fill_follow_the_skewed_reserves() {
    let world = World::new();
    let alice = world.funded(1, 27);

    assert_eq!(world.buy(&alice, Order::new(Outcome::Yes, 10)), Ok(17));
    assert_eq!(world.split(&alice, 17), Ok(()));
    world.unsigned();

    let client = world.client();

    for (side, shares_out, usdc_out) in [(Outcome::Yes, 16, 7), (Outcome::No, 18, 6)] {
        assert_eq!(client.quote_buy(&side, &10).shares_out, shares_out);
        assert_eq!(client.quote_sell(&side, &17).usdc_out, usdc_out);
    }
}

#[derive(Clone, Copy, Debug)]
enum Forgery {
    Size,
    Outcome,
    Minimum,
    Deadline,
    Instance,
    MissingTransfer,
    OtherSigner,
}

#[test]
fn a_buy_needs_a_signature_for_exactly_this_trade() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let bob = world.funded(2, 100);
    let other = register_market(&world.env, None, &world.provider.address, FEE_BPS);
    let order = Order::new(Outcome::Yes, 10);
    let before = books(&world, &alice);

    for forgery in [
        Forgery::Size,
        Forgery::Outcome,
        Forgery::Minimum,
        Forgery::Deadline,
        Forgery::Instance,
        Forgery::MissingTransfer,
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
            _ => order,
        };
        let mut authorized = world.buy_call(&alice.address, signed);

        match forgery {
            Forgery::Instance => retarget(&mut authorized, &other),
            Forgery::MissingTransfer => authorized.sub_invocations = Default::default(),
            _ => {}
        }

        match forgery {
            Forgery::OtherSigner => world.impersonate(&bob, &alice.address, authorized),
            _ => world.sign(&alice, authorized),
        }

        assert_eq!(
            world.submit_buy(&alice.address, order),
            Err(Failure::Host),
            "{forgery:?}"
        );
        assert_eq!(books(&world, &alice), before, "{forgery:?}");
    }
}

fn retarget(invocation: &mut soroban_sdk::xdr::SorobanAuthorizedInvocation, market: &Address) {
    if let soroban_sdk::xdr::SorobanAuthorizedFunction::ContractFn(call) = &mut invocation.function
    {
        call.contract_address = market.into();
    }
}

#[test]
fn a_consumed_signature_cannot_buy_twice() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let order = Order::new(Outcome::Yes, 10);
    let entry = world.entry(&alice, world.buy_call(&alice.address, order));

    world.env.set_auths(std::slice::from_ref(&entry));

    assert_eq!(world.submit_buy(&alice.address, order), Ok(17));

    world.env.set_auths(&[entry]);

    assert_eq!(world.submit_buy(&alice.address, order), Err(Failure::Host));
    assert_eq!(world.balance(&alice.address), 90);
}

#[test]
fn a_refused_buy_changes_nothing() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let order = Order::new(Outcome::Yes, 10);
    let over = i128::try_from(MAX_SUPPLY).unwrap() + 1;
    let before = books(&world, &alice);
    let cases = [
        (
            Order { size: 0, ..order },
            refused(MarketError::InvalidAmount),
        ),
        (
            Order { size: -1, ..order },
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
                min_out: i128::MIN,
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
        (Order { size: 1, ..order }, refused(MarketError::DustTrade)),
        (
            Order {
                min_out: 18,
                ..order
            },
            refused(MarketError::Slippage),
        ),
        (
            Order {
                min_out: i128::MAX,
                ..order
            },
            refused(MarketError::Slippage),
        ),
        (Order { size: 101, ..order }, Err(Failure::Contract(10))),
    ];

    for (case, expected) in cases {
        assert_eq!(world.buy(&alice, case), expected, "{case:?}");
        assert_eq!(books(&world, &alice), before, "{case:?}");
    }

    assert_eq!(
        world.buy(
            &alice,
            Order {
                min_out: 17,
                ..order
            }
        ),
        Ok(17)
    );
}

#[test]
fn a_buy_is_live_until_just_before_its_deadline_and_the_cutoff() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let order = Order::new(Outcome::Yes, 10);

    world.env.ledger().set_timestamp(CUTOFF - 1);

    assert_eq!(world.buy(&alice, order), Ok(17));

    world.env.ledger().set_timestamp(CUTOFF);

    assert_eq!(world.buy(&alice, order), refused(MarketError::Closed));
}

#[test]
fn a_buy_checks_the_owner_the_market_and_the_pool_first() {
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
            world.submit_buy(&owner, order),
            refused(MarketError::InvalidOwner)
        );
    }

    assert_eq!(world.buy(&alice, order), refused(MarketError::Unseeded));

    world.env.ledger().set_timestamp(CUTOFF);

    assert_eq!(world.buy(&alice, order), refused(MarketError::Closed));

    world.resolve_void();
    world.unsigned();

    assert_eq!(
        outcome(world.client().try_quote_buy(&Outcome::Yes, &10)).map(|_| ()),
        Err(Failure::Market(MarketError::Closed))
    );
}

#[test]
fn buys_share_the_supply_cap_with_splits() {
    let world = World::new();
    let cap = i128::try_from(MAX_SUPPLY).unwrap();
    let alice = world.funded(1, cap);
    let bob = world.funded(2, 100);

    assert_eq!(world.split(&alice, cap - 109), Ok(()));
    assert_eq!(
        world.buy(&bob, Order::new(Outcome::No, 11)),
        refused(MarketError::SupplyLimit)
    );
    assert!(world.buy(&bob, Order::new(Outcome::No, 10)).is_ok());
    assert_eq!(world.client().state().backing, MAX_SUPPLY);
}

#[test]
fn unpaid_fees_must_stay_covered_before_more_money_moves() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let order = Order::new(Outcome::Yes, 10);

    assert_eq!(world.buy(&alice, order), Ok(17));
    assert_eq!(world.split(&alice, 5), Ok(()));

    world.claw_back(&world.market, 1);

    let before = books(&world, &alice);

    assert_eq!(before.3, 114);
    assert_eq!(world.buy(&alice, order), refused(MarketError::Invariant));
    assert_eq!(
        world.split(&alice, 5),
        Err(Failure::Market(MarketError::Invariant))
    );
    assert_eq!(
        world.merge(&alice, 5),
        Err(Failure::Market(MarketError::Invariant))
    );
    assert_eq!(books(&world, &alice), before);

    world.mint(&world.market, 1);

    assert_eq!(world.merge(&alice, 5), Ok(()));
    assert_eq!(world.buy(&alice, order), Ok(16));
}
