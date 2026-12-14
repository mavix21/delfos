use market::{
    MarketError, Outcome, Pool, PoolRedeemed, Position, Reserves, Resolution, Seeded, State,
    MAX_SUPPLY,
};
use soroban_sdk::testutils::{Events as _, Ledger as _};
use soroban_sdk::Event as _;

use crate::fixture::CUTOFF;
use crate::world::{decoded, Failure, Order, World, LIQUIDITY};

fn refused(error: MarketError) -> Result<(), Failure> {
    Err(Failure::Market(error))
}

fn unpaid(error: MarketError) -> Result<i128, Failure> {
    Err(Failure::Market(error))
}

fn funded(yes: u128, no: u128) -> Pool {
    Pool::Funded(Reserves { yes, no, fees: 0 })
}

#[test]
fn the_provider_seeds_equal_reserves_once() {
    let world = World::unseeded();
    let provider = world.provider.address.clone();

    world.mint(&provider, 2 * LIQUIDITY);

    assert_eq!(world.seed(LIQUIDITY), Ok(()));

    let events = world.env.events().all().filter_by_contract(&world.market);
    let expected = Seeded {
        provider: provider.clone(),
        amount: LIQUIDITY,
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.market)]
    );
    assert_eq!(world.client().pool(), funded(100, 100));
    assert_eq!(world.client().position(&provider), Position::default());

    let state = world.client().state();

    assert_eq!((state.yes, state.no, state.backing), (100, 100, 100));
    assert_eq!(world.balance(&world.market), 100);
    assert_eq!(world.seed(1), refused(MarketError::AlreadySeeded));
    assert_eq!(world.balance(&provider), 100);
}

#[test]
fn a_refused_seed_leaves_the_pool_empty() {
    let world = World::unseeded();
    let outsider = world.funded(1, 100);
    let cap = i128::try_from(MAX_SUPPLY).unwrap();

    for (amount, error) in [
        (0, MarketError::InvalidAmount),
        (-1, MarketError::InvalidAmount),
        (cap, MarketError::SupplyLimit),
        (i128::MAX, MarketError::SupplyLimit),
    ] {
        assert_eq!(world.seed(amount), refused(error), "{amount}");
    }

    world.impersonate(&outsider, &world.provider.address, world.seed_call(10));

    assert_eq!(decoded(world.client().try_seed(&10)), Err(Failure::Host));
    assert_eq!(world.seed(10), Err(Failure::Contract(10)));
    assert_eq!(world.client().pool(), Pool::Empty);
    assert_eq!(world.client().state(), State::default());
    assert_eq!(world.balance(&outsider.address), 100);
}

#[test]
fn the_largest_seed_leaves_headroom_for_one_set() {
    let world = World::unseeded();
    let cap = i128::try_from(MAX_SUPPLY).unwrap();

    world.mint(&world.provider.address, cap);

    assert_eq!(world.seed(cap - 1), Ok(()));
    assert_eq!(world.client().state().backing, MAX_SUPPLY - 1);
}

#[test]
fn an_unseeded_market_takes_no_sets_and_still_expires() {
    let world = World::unseeded();
    let alice = world.funded(1, 100);

    assert_eq!(world.split(&alice, 1), refused(MarketError::Unseeded));
    assert_eq!(world.merge(&alice, 1), refused(MarketError::Unseeded));
    assert_eq!(world.redeem_pool(), unpaid(MarketError::Unresolved));

    world.env.ledger().set_timestamp(CUTOFF);

    assert_eq!(world.seed(10), refused(MarketError::Closed));
    assert_eq!(world.split(&alice, 1), refused(MarketError::Closed));

    world.resolve_void();

    assert_eq!(world.redeem_pool(), unpaid(MarketError::Unseeded));
    assert_eq!(world.client().pool(), Pool::Empty);
}

#[test]
fn a_blocked_liquidation_keeps_the_inventory_until_it_pays_once() {
    let world = World::new();
    let provider = world.provider.address.clone();

    world.resolve_void();
    world.set_authorized(&provider, false);

    assert_eq!(world.redeem_pool(), Err(Failure::Contract(11)));
    assert_eq!(world.client().pool(), funded(100, 100));
    assert_eq!(world.client().state().backing, 100);

    world.set_authorized(&provider, true);

    assert_eq!(world.redeem_pool(), Ok(100));

    let events = world.env.events().all().filter_by_contract(&world.market);
    let expected = PoolRedeemed {
        provider: provider.clone(),
        yes: 100,
        no: 100,
        result: Resolution::Void,
        payout: 100,
        fees: 0,
        paid: 100,
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.market)]
    );
    assert_eq!(world.client().pool(), Pool::Paid);
    assert_eq!(world.redeem_pool(), unpaid(MarketError::PoolPaid));
    assert_eq!(world.balance(&provider), 100);
    assert_eq!(world.balance(&world.market), 0);
}

#[test]
fn donations_stay_out_of_the_seed_and_its_payout() {
    let world = World::unseeded();
    let alice = world.funded(1, 40);

    world.donate(&alice, 40);
    world.mint(&world.provider.address, LIQUIDITY);

    assert_eq!(world.seed(LIQUIDITY), Ok(()));
    assert_eq!(world.client().pool(), funded(100, 100));
    assert_eq!(world.client().state().backing, 100);

    world.resolve_void();

    assert_eq!(world.redeem_pool(), Ok(100));
    assert_eq!(world.balance(&world.market), 40);
}

#[test]
fn a_fee_shortfall_holds_every_claim_until_topped_up() {
    let world = World::new();
    let alice = world.funded(1, 10);

    assert_eq!(world.buy(&alice, Order::new(Outcome::Yes, 10)), Ok(17));

    world.resolve_void();
    world.claw_back(&world.market, 1);

    assert_eq!(world.redeem_pool(), unpaid(MarketError::Invariant));
    assert_eq!(
        world.redeem_for(&alice.address),
        unpaid(MarketError::Invariant)
    );

    world.mint(&world.market, 1);

    assert_eq!(world.redeem_pool(), Ok(101));
    assert_eq!(world.redeem_for(&alice.address), Ok(8));
}

#[test]
fn the_provider_claims_personal_sets_and_the_pool_separately() {
    let world = World::new();
    let provider = world.provider.clone();

    world.mint(&provider.address, 30);

    assert_eq!(world.split(&provider, 30), Ok(()));

    world.resolve_void();

    assert_eq!(world.redeem_pool(), Ok(100));
    assert_eq!(
        world.client().position(&provider.address),
        Position { yes: 30, no: 30 }
    );
    assert_eq!(world.redeem_for(&provider.address), Ok(30));
    assert_eq!(world.balance(&provider.address), 130);
}
