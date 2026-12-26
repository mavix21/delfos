use factory::{FactoryError, Listed, Listing};
use market::{Pool, Reserves};
use resolver::market::Resolution;
use resolver::RoundTerms;
use soroban_sdk::testutils::Events as _;
use soroban_sdk::{BytesN, Event as _, Symbol};

use crate::fixture::{register_market, CUTOFF, FEE_BPS};
use crate::identity::RULES_HASH;
use crate::world::{World, SEED, START};

#[test]
fn one_signed_call_creates_binds_seeds_and_registers_the_round() {
    let world = World::new();
    let provider = world.provider.address.clone();

    world.at(START);
    world.fixing(START, 10_000);
    world.mint(&provider, SEED);
    world.at(START + 89);

    let market = world.list(START, SEED).expect("a listed round");
    let events = world.env.events().all().filter_by_contract(&world.factory);
    let listing = Listing {
        question: Symbol::new(&world.env, "btc_higher_v1"),
        start: START,
        cutoff: CUTOFF,
        resolver: world.resolver.clone(),
        provider: provider.clone(),
        fee_bps: FEE_BPS,
        rules_hash: BytesN::from_array(&world.env, &RULES_HASH),
        amount: SEED,
    };
    let announced = Listed {
        market: market.clone(),
        start: START,
        listing: listing.clone(),
    };

    assert_eq!(
        events,
        std::vec![announced.to_xdr(&world.env, &world.factory)]
    );
    assert_eq!(market, world.predicted(START));
    assert_eq!(world.balance(&provider), 0);
    assert_eq!(world.balance(&market), SEED);
    assert_eq!(
        world.market(&market).pool(),
        Pool::Funded(Reserves {
            yes: SEED.unsigned_abs(),
            no: SEED.unsigned_abs(),
            fees: 0,
        })
    );
    assert_eq!(world.market(&market).state().backing, SEED.unsigned_abs());
    assert_eq!(
        world.resolver().round(&market),
        RoundTerms {
            start: START,
            end: CUTOFF,
            rules_hash: listing.rules_hash.clone(),
        }
    );
    assert_eq!(world.client().market_at(&START), Some(market.clone()));
    assert_eq!(world.client().listing(&market), listing);
    assert!(world.client().is_market(&market));
}

#[test]
fn membership_belongs_only_to_listings_and_outlives_the_payout() {
    let world = World::new();
    let market = world.listed(START);
    let lookalike = register_market(
        &world.env,
        Some(world.resolver.clone()),
        &world.provider.address,
        FEE_BPS,
    );

    assert!(!world.client().is_market(&lookalike));
    assert_eq!(
        world.client().try_listing(&lookalike),
        Err(Ok(FactoryError::NotListed))
    );

    world.at(CUTOFF + 5);
    world.fixing(CUTOFF, 10_100);

    assert_eq!(world.resolver().resolve(&market), Resolution::Yes);
    assert_eq!(world.market(&market).redeem_pool(), SEED);
    assert_eq!(world.balance(&world.provider.address), SEED);
    assert!(world.client().is_market(&market));
}
