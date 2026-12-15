use market::{Finality, MarketError, Outcome};
use resolver::market::Resolution;
use resolver::{Reason, ResolverError};
use soroban_sdk::testutils::Events as _;
use soroban_sdk::InvokeError;

use crate::doubles::Behavior;
use crate::factory::TestFactoryClient;
use crate::stub_market::{StubBehavior, StubMarket, StubMarketClient};
use crate::world::{refused, World, END, START};

#[test]
fn a_missing_close_is_retried_until_the_exact_tick_is_recorded() {
    let world = World::new();
    let market = world.listed_round(1, START);
    let trader = world.trader(1, 10);

    world.at(END);
    world.agreeing_checks(END);

    assert_eq!(
        world.resolve(&market),
        Err(Some(ResolverError::PrimaryUnavailable))
    );
    assert_eq!(world.market(&market).state().finality, Finality::Open);
    assert_eq!(
        world
            .market(&market)
            .try_quote_buy(&Outcome::Yes, &10)
            .map(|_| ()),
        Err(Ok(MarketError::Closed))
    );
    assert_eq!(world.balance(&trader.address), 10);

    world.at(END + 899);
    world.primary(END, 10_100);
    world.primary(END + 300, 9_000);
    world.primary(END + 600, 9_000);

    assert_eq!(world.resolve(&market), Ok(Resolution::Yes));
    assert_eq!(world.client().fixing(&END).captured_at, END + 899);
}

#[test]
fn a_close_nobody_recorded_in_time_voids_without_reading_any_feed() {
    let world = World::new();
    let market = world.listed_round(1, START);

    world.primary(END, 20_000);
    world.feeds.reflector_behaves("base", Behavior::Panic);
    world
        .feeds
        .redstone_behaves("read_price_data", Behavior::Panic);
    world.feeds.chainlink_behaves(Behavior::Panic);
    world.at(END + 900);

    assert_eq!(world.resolve(&market), Ok(Resolution::Void));
    world.assert_finalized(&market, Resolution::Void, Reason::MissingClose);
    assert_eq!(
        refused(world.client().try_fixing(&END)),
        Some(ResolverError::MissingFixing)
    );
}

#[test]
fn a_recorded_close_decides_however_late_it_is_delivered() {
    let world = World::new();
    let market = world.listed_round(1, START);

    world.closes_at(END, 10_100);
    world.fix(END);
    world.feeds.reflector_behaves("base", Behavior::Panic);
    world.at(END + 86_400);

    assert_eq!(world.resolve(&market), Ok(Resolution::Yes));
}

#[test]
fn a_resolution_the_market_does_not_record_rolls_everything_back() {
    let world = World::new();

    world.open(START, 10_000);

    let provider = world.provider.address.clone();
    let terms = market::Config {
        rules_hash: world.rules_hash(START, &provider, 0),
        cutoff: END,
        resolver: Some(world.resolver.clone()),
        usdc: world.usdc.clone(),
        provider,
        fee_bps: 0,
    };
    let market = world.env.register(StubMarket, (terms,));

    world.unsigned();
    TestFactoryClient::new(&world.env, &world.factory).bind(&world.resolver, &market, &START);
    world.closes_at(END, 10_100);

    for (case, behavior, error) in [
        (
            "refused",
            StubBehavior::Refuse,
            Err(InvokeError::Contract(MarketError::Invariant as u32)),
        ),
        (
            "ignored",
            StubBehavior::Ignore,
            Ok(ResolverError::Invariant),
        ),
    ] {
        StubMarketClient::new(&world.env, &market).behave(&behavior);
        world.unsigned();

        assert_eq!(
            world.client().try_resolve(&market).err(),
            Some(error),
            "{case}"
        );
        assert!(world.env.events().all().events().is_empty(), "{case}");
        assert_eq!(
            refused(world.client().try_fixing(&END)),
            Some(ResolverError::MissingFixing),
            "{case}"
        );
    }

    StubMarketClient::new(&world.env, &market).behave(&StubBehavior::Record);

    assert_eq!(world.resolve(&market), Ok(Resolution::Yes));
}
