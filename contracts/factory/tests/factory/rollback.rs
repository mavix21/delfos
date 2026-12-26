use factory::{Config, FactoryError};
use resolver::ResolverError;
use soroban_sdk::{Address, IntoVal};

use crate::world::{Refusal, Setup, World, SEED, START};

const SAC_BALANCE_ERROR: u32 = 10;

fn assert_untouched(world: &World, start: u64, provider_balance: i128) {
    let market = world.predicted(start);

    assert_eq!(world.balance(&world.provider.address), provider_balance);
    assert_eq!(market.executable(), None);
    assert_eq!(
        world.resolver().try_round(&market),
        Err(Ok(ResolverError::Unbound))
    );
    assert_eq!(world.client().market_at(&start), None);
    assert!(!world.client().is_market(&market));
}

fn funded(world: &World) {
    world.open(START);
    world.mint(&world.provider.address, SEED);
}

fn funded_listing(world: &World) -> Result<Address, Refusal> {
    funded(world);
    world.list(START, SEED)
}

fn signed_without_transfer(world: &World) -> Result<Address, Refusal> {
    let seed = world.call(
        &world.predicted(START),
        "seed",
        (SEED,).into_val(&world.env),
        std::vec![],
    );
    let root = world.call(
        &world.factory,
        "list_round",
        (START, SEED).into_val(&world.env),
        std::vec![seed],
    );

    world.sign(&world.provider, root);
    world.submit(START, SEED)
}

struct Case {
    name: &'static str,
    world: fn() -> World,
    attempt: fn(&World) -> Result<Address, Refusal>,
    refusal: Refusal,
}

#[test]
fn a_refused_listing_leaves_no_trace() {
    let cases = [
        Case {
            name: "a Resolver running other code",
            world: || {
                World::with(
                    |setup| Config {
                        resolver_hash: setup.market_hash.clone(),
                        ..setup.terms()
                    },
                    |_, factory| factory.clone(),
                )
            },
            attempt: funded_listing,
            refusal: FactoryError::ResolverMismatch.into(),
        },
        Case {
            name: "a Resolver that serves another factory",
            world: || World::with(Setup::terms, |setup, _| setup.deployer.clone()),
            attempt: funded_listing,
            refusal: Refusal::Host,
        },
        Case {
            name: "no provider signature",
            world: World::new,
            attempt: |world| {
                funded(world);
                world.env.set_auths(&[]);
                world.submit(START, SEED)
            },
            refusal: Refusal::Host,
        },
        Case {
            name: "a signature that leaves out the transfer",
            world: World::new,
            attempt: |world| {
                funded(world);
                signed_without_transfer(world)
            },
            refusal: Refusal::Host,
        },
        Case {
            name: "no opening fixing",
            world: World::new,
            attempt: |world| {
                world.at(START + 5);
                world.mint(&world.provider.address, SEED);
                world.list(START, SEED)
            },
            refusal: Refusal::Contract(ResolverError::MissingFixing as u32),
        },
        Case {
            name: "a divergent opening",
            world: World::new,
            attempt: |world| {
                world.at(START + 5);
                world.checked_fixing(START, 10_000, 10_200);
                world.mint(&world.provider.address, SEED);
                world.list(START, SEED)
            },
            refusal: Refusal::Contract(ResolverError::DivergentOpening as u32),
        },
        Case {
            name: "an opening window that has closed",
            world: World::new,
            attempt: |world| {
                funded(world);
                world.at(START + 90);
                world.list(START, SEED)
            },
            refusal: FactoryError::WindowClosed.into(),
        },
    ];

    for case in cases {
        let world = (case.world)();

        assert_eq!((case.attempt)(&world), Err(case.refusal), "{}", case.name);
        assert_untouched(&world, START, SEED);
    }
}

#[test]
fn a_provider_short_of_funds_can_list_the_same_round_after_topping_up() {
    let world = World::new();

    world.open(START);
    world.mint(&world.provider.address, SEED - 1);

    assert_eq!(
        world.list(START, SEED),
        Err(Refusal::Contract(SAC_BALANCE_ERROR))
    );
    assert_untouched(&world, START, SEED - 1);

    world.mint(&world.provider.address, 1);

    assert_eq!(world.list(START, SEED), Ok(world.predicted(START)));
    assert_eq!(world.balance(&world.provider.address), 0);
}

#[test]
fn competing_listings_for_one_round_debit_the_provider_once() {
    let world = World::new();

    world.open(START);
    world.mint(&world.provider.address, 2 * SEED);

    assert_eq!(world.list(START, SEED), Ok(world.predicted(START)));
    assert_eq!(
        world.list(START, SEED / 2),
        Err(FactoryError::AlreadyListed.into())
    );
    assert_eq!(world.balance(&world.provider.address), SEED);
    assert_eq!(world.client().listing(&world.predicted(START)).amount, SEED);
}
