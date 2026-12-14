use market::{Finality, MarketError, Resolution, Resolved};
use soroban_sdk::testutils::{Events as _, Ledger as _};
use soroban_sdk::xdr::{ScErrorCode, ScErrorType};
use soroban_sdk::{Error, Event as _, IntoVal};

use crate::fixture::CUTOFF;
use crate::resolver::{TestResolver, TestResolverClient};
use crate::world::{outcome, Failure, World};

fn resolved_world() -> (World, soroban_sdk::Address) {
    let env = crate::fixture::testnet();
    let resolver = env.register(TestResolver, ());
    let world = World::in_env(env, Some(resolver.clone()));

    (world, resolver)
}

fn refusal(error: MarketError) -> Error {
    Error::from_contract_error(error as u32)
}

#[test]
fn the_configured_resolver_records_one_final_result() {
    let (world, resolver) = resolved_world();
    let alice = world.funded(1, 100);

    assert_eq!(world.split(&alice, 40), Ok(()));

    world.unsigned();
    world.env.ledger().set_timestamp(CUTOFF - 1);

    let client = TestResolverClient::new(&world.env, &resolver);

    assert_eq!(
        client.try_record(&world.market, &Resolution::Yes),
        Err(Ok(refusal(MarketError::TooEarly)))
    );

    world.env.ledger().set_timestamp(CUTOFF);

    assert_eq!(
        client.try_record(&world.market, &Resolution::Yes),
        Ok(Ok(()))
    );

    let events = world.env.events().all().filter_by_contract(&world.market);
    let expected = Resolved {
        result: Resolution::Yes,
    };

    assert_eq!(
        events,
        std::vec![expected.to_xdr(&world.env, &world.market)]
    );

    for result in [Resolution::Yes, Resolution::No, Resolution::Void] {
        assert_eq!(
            client.try_record(&world.market, &result),
            Err(Ok(refusal(MarketError::AlreadyResolved))),
            "{result:?}"
        );
    }

    let state = world.client().state();

    assert_eq!(state.finality, Finality::Final(Resolution::Yes));
    assert_eq!((state.yes, state.no, state.backing), (140, 140, 140));
    assert_eq!(world.balance(&world.market), 140);

    let closed = Err(Failure::Market(MarketError::Closed));

    assert_eq!(world.split(&alice, 1), closed);
    assert_eq!(world.merge(&alice, 1), closed);
}

#[test]
fn nobody_else_can_resolve_a_market_that_has_a_resolver() {
    let (world, _) = resolved_world();
    let outsider = world.env.register(TestResolver, ());
    let alice = world.funded(1, 1);

    world.env.ledger().set_timestamp(CUTOFF);

    let client = TestResolverClient::new(&world.env, &outsider);

    assert_eq!(
        client.try_record(&world.market, &Resolution::Void),
        Err(Ok(Error::from_type_and_code(
            ScErrorType::Context,
            ScErrorCode::InvalidAction,
        )))
    );

    let args = (Resolution::Void,).into_val(&world.env);

    world.sign(
        &alice,
        world.call(&world.market, "resolve", args, std::vec![]),
    );

    assert_eq!(
        outcome(world.client().try_resolve(&Resolution::Void)),
        Err(Failure::Host)
    );
    assert_eq!(world.client().state().finality, Finality::Open);
}

#[test]
fn a_market_without_a_resolver_only_ever_voids() {
    let world = World::new();

    world.unsigned();

    assert_eq!(
        outcome(world.client().try_resolve(&Resolution::Void)),
        Err(Failure::Market(MarketError::TooEarly))
    );

    world.env.ledger().set_timestamp(CUTOFF);

    for result in [Resolution::Yes, Resolution::No] {
        assert_eq!(
            outcome(world.client().try_resolve(&result)),
            Err(Failure::Market(MarketError::InvalidConfig)),
            "{result:?}"
        );
    }

    assert_eq!(
        outcome(world.client().try_resolve(&Resolution::Void)),
        Ok(())
    );
    assert_eq!(
        world.client().state().finality,
        Finality::Final(Resolution::Void)
    );
}
