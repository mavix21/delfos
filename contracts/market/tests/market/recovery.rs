use market::{Finality, MarketError, Outcome, Pool, Reserves, Resolution};
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::Val;

use crate::fixture::CUTOFF;
use crate::world::{decoded, Failure, Order, World};

fn advance(world: &World, ledgers: u32) {
    world.env.ledger().with_mut(|ledger| {
        ledger.sequence_number += ledgers;
    });
}

fn max_ttl(world: &World) -> u32 {
    world
        .env
        .as_contract(&world.market, || world.env.storage().max_ttl())
}

fn restored(world: &World) -> bool {
    world.env.cost_estimate().resources().disk_read_entries > 0
}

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
        decoded(world.client().try_redeem_for(&alice.address)),
        Ok(40)
    );

    let resources = world.env.cost_estimate().resources();

    assert!(resources.disk_read_entries > 0);
    assert_eq!(
        decoded(world.client().try_redeem_for(&alice.address)),
        Err(Failure::Market(MarketError::EmptyPosition))
    );
    assert_eq!(world.balance(&alice.address), 100);
}

#[test]
fn an_archived_pool_is_restored_and_liquidated_once() {
    let world = World::new();
    let alice = world.funded(1, 100);

    assert_eq!(world.buy(&alice, Order::new(Outcome::Yes, 10)), Ok(17));

    advance(&world, max_ttl(&world) + 1);
    world.env.ledger().set_timestamp(CUTOFF);
    world.unsigned();
    world.client().resolve(&Resolution::Void);

    assert_eq!(
        world.client().pool(),
        Pool::Funded(Reserves {
            yes: 92,
            no: 109,
            fees: 1,
        })
    );

    advance(&world, max_ttl(&world) + 1);

    assert_eq!(world.redeem_pool(), Ok(101));
    assert!(restored(&world));
    assert_eq!(world.redeem_for(&alice.address), Ok(8));
    assert_eq!(world.balance(&world.market), 1);

    advance(&world, max_ttl(&world) + 1);

    assert_eq!(
        world.redeem_pool(),
        Err(Failure::Market(MarketError::PoolPaid))
    );
    assert_eq!(world.client().pool(), Pool::Paid);
    assert_eq!(
        world.client().state().finality,
        Finality::Final(Resolution::Void)
    );
    assert_eq!(
        decoded(world.client().try_quote_buy(&Outcome::Yes, &10)).map(|_| ()),
        Err(Failure::Market(MarketError::Closed))
    );
    assert_eq!(world.balance(&world.provider.address), 101);
}

#[test]
fn each_trade_refreshes_the_lifetime_of_the_entries_it_touches() {
    for selling in [false, true] {
        let world = World::new();
        let alice = world.funded(1, 100);
        let order = Order::new(Outcome::Yes, 10);
        let max_ttl = max_ttl(&world);

        assert_eq!(world.buy(&alice, order), Ok(17));

        advance(&world, max_ttl / 2 + 1);

        if selling {
            assert!(world.sell(&alice, order).is_ok());
        } else {
            assert!(world.buy(&alice, order).is_ok());
        }

        world.env.as_contract(&world.market, || {
            let persistent = world.env.storage().persistent();
            let positions: std::vec::Vec<u32> = persistent
                .all()
                .keys()
                .iter()
                .filter(|key| persistent.has(key))
                .map(|key: Val| persistent.get_ttl(&key))
                .collect();

            assert_eq!(world.env.storage().instance().get_ttl(), max_ttl);
            assert_eq!(positions, std::vec![max_ttl], "selling: {selling}");
        });
    }
}
