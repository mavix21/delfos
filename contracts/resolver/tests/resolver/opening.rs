use market::{Outcome, Pool, Reserves};
use resolver::{Bound, ResolverError, RoundTerms};
use soroban_sdk::testutils::{Address as _, Events as _};
use soroban_sdk::xdr::{ScErrorCode, ScErrorType};
use soroban_sdk::{Address, Error, Event as _, Executable, IntoVal};

use crate::factory::{TestFactory, TestFactoryClient};
use crate::fixture::{register_market, FEE_BPS};
use crate::world::{refused, World, END, SEED, START};

fn refusal(error: ResolverError) -> Error {
    Error::from_contract_error(error as u32)
}

fn forwarded(world: &World, market: &Address, start: u64) -> Result<(), Error> {
    world.unsigned();

    TestFactoryClient::new(&world.env, &world.factory)
        .try_bind(&world.resolver, market, &start)
        .map(|_| ())
        .map_err(|error| error.expect("a host or contract error"))
}

fn market_for(world: &World, start: u64) -> Address {
    world.env.register(
        market::Market,
        (
            world.rules_hash(start, &world.provider.address, FEE_BPS),
            start + 300,
            Some(world.resolver.clone()),
            world.provider.address.clone(),
            FEE_BPS,
        ),
    )
}

#[test]
fn the_factory_lists_a_bound_and_seeded_round_that_trades() {
    let world = World::new();

    world.open(START, 10_000);
    world.mint(&world.provider.address, SEED);

    let listing = world.listing(START);
    let market = world.list(1, &listing).expect("a listed round");
    let terms = RoundTerms {
        start: START,
        end: END,
        rules_hash: listing.rules_hash.clone(),
    };

    assert_eq!(world.client().round(&market), terms);
    assert!(TestFactoryClient::new(&world.env, &world.factory).is_market(&market));
    assert_eq!(
        world.market(&market).pool(),
        Pool::Funded(Reserves {
            yes: SEED.unsigned_abs(),
            no: SEED.unsigned_abs(),
            fees: 0,
        })
    );

    let trader = world.trader(1, 1_000);

    assert_eq!(world.buy(&market, &trader, Outcome::Yes, 1_000), 1_959);
}

#[test]
fn a_binding_is_announced_once() {
    let world = World::new();

    world.open(START, 10_000);

    let market = market_for(&world, START);

    assert_eq!(forwarded(&world, &market, START), Ok(()));

    let events = world.env.events().all().filter_by_contract(&world.resolver);
    let expected = Bound {
        market: market.clone(),
        terms: world.client().round(&market),
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.resolver)]
    );
    assert_eq!(
        forwarded(&world, &market, START),
        Err(refusal(ResolverError::AlreadyBound))
    );
}

#[test]
fn nobody_but_the_factory_binds_a_market() {
    let world = World::new();

    world.open(START, 10_000);

    let market = market_for(&world, START);
    let denied = Error::from_type_and_code(ScErrorType::Context, ScErrorCode::InvalidAction);
    let impostor = world.env.register(TestFactory, ());

    world.unsigned();

    assert_eq!(
        world.client().try_bind(&market, &START),
        Err(Err(soroban_sdk::InvokeError::Abort))
    );
    assert_eq!(
        TestFactoryClient::new(&world.env, &impostor)
            .try_bind(&world.resolver, &market, &START)
            .map(|_| ()),
        Err(Ok(denied))
    );

    let args = (market.clone(), START).into_val(&world.env);

    world.sign(
        &world.provider,
        world.call(&world.resolver, "bind", args, std::vec![]),
    );

    assert_eq!(
        world.client().try_bind(&market, &START),
        Err(Err(soroban_sdk::InvokeError::Abort))
    );
    assert_eq!(
        refused(world.client().try_round(&market)),
        Some(ResolverError::Unbound)
    );
    assert_eq!(forwarded(&world, &market, START), Ok(()));
}

#[test]
fn a_binding_needs_an_accepted_opening_inside_the_opening_window() {
    let world = World::new();
    let market = market_for(&world, START);
    let refused_with = |start, error| {
        assert_eq!(forwarded(&world, &market, start), Err(refusal(error)));
    };

    world.at(START - 1);
    refused_with(START, ResolverError::TooEarly);
    refused_with(START + 1, ResolverError::InvalidTime);
    world.at(START);
    refused_with(START, ResolverError::MissingFixing);
    world.open(START, 10_000);
    world.at(START + 90);
    refused_with(START, ResolverError::WindowClosed);
    world.at(START + 89);

    assert_eq!(forwarded(&world, &market, START), Ok(()));

    world.at(END + 5);
    world.primary(END, 10_000);
    world.redstone(20_000_000_000, END * 1_000);
    world.chainlink(100 * 1_000_000_000_000_000_000, END);
    world.fix(END);

    assert_eq!(
        forwarded(&world, &market_for(&world, END), END),
        Err(refusal(ResolverError::DivergentOpening))
    );
}

#[derive(Clone, Copy, Debug)]
enum Flaw {
    OtherResolver,
    NoResolver,
    OtherCutoff,
    OtherProvider,
    OtherRules,
    OtherFeeInRules,
    Seeded,
    NotAMarket,
}

fn flawed(world: &World, flaw: Flaw) -> Address {
    let provider = world.provider.address.clone();
    let other = Address::generate(&world.env);
    let rules = world.rules_hash(START, &provider, FEE_BPS);
    let resolver = Some(world.resolver.clone());
    let deploy = |rules: &soroban_sdk::BytesN<32>,
                  cutoff: u64,
                  resolver: &Option<Address>,
                  provider: &Address| {
        world.env.register(
            market::Market,
            (
                rules.clone(),
                cutoff,
                resolver.clone(),
                provider.clone(),
                FEE_BPS,
            ),
        )
    };

    match flaw {
        Flaw::OtherResolver => {
            let stranger = Some(world.env.register(TestFactory, ()));

            deploy(&rules, END, &stranger, &provider)
        }
        Flaw::NoResolver => deploy(&rules, END, &None, &provider),
        Flaw::OtherCutoff => deploy(&rules, END + 300, &resolver, &provider),
        Flaw::OtherProvider => deploy(&rules, END, &resolver, &other),
        Flaw::OtherRules => register_market(&world.env, resolver, &provider, FEE_BPS),
        Flaw::OtherFeeInRules => {
            let rules = world.rules_hash(START, &provider, FEE_BPS + 1);

            deploy(&rules, END, &resolver, &provider)
        }
        Flaw::Seeded => {
            let market = market_for(world, START);

            world.mint(&provider, SEED);
            world.seed(&market, SEED);

            market
        }
        Flaw::NotAMarket => world.usdc.clone(),
    }
}

#[test]
fn a_binding_needs_the_canonical_untraded_market() {
    for flaw in [
        Flaw::OtherResolver,
        Flaw::NoResolver,
        Flaw::OtherCutoff,
        Flaw::OtherProvider,
        Flaw::OtherRules,
        Flaw::OtherFeeInRules,
        Flaw::Seeded,
        Flaw::NotAMarket,
    ] {
        let world = World::new();

        world.open(START, 10_000);

        let market = flawed(&world, flaw);

        assert_eq!(
            forwarded(&world, &market, START),
            Err(refusal(ResolverError::MarketMismatch)),
            "{flaw:?}"
        );
    }
}

#[test]
fn a_failed_seed_leaves_no_binding_or_registration() {
    let world = World::new();

    world.open(START, 10_000);
    world.mint(&world.provider.address, SEED - 1);

    let listing = world.listing(START);
    let market = world.predicted_market(1);

    assert_eq!(world.list(1, &listing), Err(Error::from_contract_error(10)));
    assert_eq!(market.executable(), None::<Executable>);
    assert_eq!(
        refused(world.client().try_round(&market)),
        Some(ResolverError::Unbound)
    );
    assert!(!TestFactoryClient::new(&world.env, &world.factory).is_market(&market));

    world.mint(&world.provider.address, 1);

    assert_eq!(world.list(1, &listing), Ok(market.clone()));
    assert_eq!(world.client().round(&market).start, START);
}
