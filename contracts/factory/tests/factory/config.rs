use factory::Config;
use soroban_sdk::testutils::storage::Instance as _;
use soroban_sdk::xdr::{ScErrorCode, ScErrorType};
use soroban_sdk::{Address, BytesN, Error, String};

use crate::fixture::{FEE_BPS, USDC_ISSUER};
use crate::signing::Signer;
use crate::world::{Setup, Terms, World};

#[test]
fn a_factory_pins_its_terms_and_publishes_the_shared_market_code() {
    let world = World::new();
    let max_ttl = world.env.storage().max_ttl();

    assert_eq!(
        world.client().config(),
        Config {
            provider: world.provider.address.clone(),
            resolver: world.resolver.clone(),
            resolver_hash: world.resolver_hash.clone(),
            market_hash: world.market_hash.clone(),
            fee_bps: FEE_BPS,
        }
    );
    world.env.as_contract(&world.factory, || {
        let tag = String::from_str(&world.env, "market_v1");

        assert_eq!(
            world.env.executable_refs().get(&tag),
            Some(world.market_hash.clone())
        );
        assert_eq!(world.env.executable_refs().get_ttl(&tag), max_ttl);
        assert_eq!(world.env.storage().instance().get_ttl(), max_ttl);
    });
}

type Variation = fn(&Setup) -> Terms;

#[test]
fn a_factory_refuses_terms_it_could_not_list_under() {
    let cases: [(&str, Variation); 8] = [
        ("the issuer as provider", |setup| Terms {
            provider: Address::from_str(&setup.env, USDC_ISSUER),
            ..setup.terms()
        }),
        ("a contract account as provider", |setup| Terms {
            provider: Signer::contract(&setup.env, 3).address,
            ..setup.terms()
        }),
        ("an account that does not exist", |setup| Terms {
            provider: Signer::classic(&setup.env, 4).address,
            ..setup.terms()
        }),
        ("a Resolver that is already deployed", |setup| Terms {
            resolver: setup.deployer.clone(),
            ..setup.terms()
        }),
        ("an account as Resolver", |setup| Terms {
            resolver: setup.provider.address.clone(),
            ..setup.terms()
        }),
        ("no Resolver code", |setup| Terms {
            resolver_hash: BytesN::from_array(&setup.env, &[0; 32]),
            ..setup.terms()
        }),
        ("market code that was never uploaded", |setup| Terms {
            market_hash: BytesN::from_array(&setup.env, &[5; 32]),
            ..setup.terms()
        }),
        ("a fee above 500 basis points", |setup| Terms {
            fee_bps: 501,
            ..setup.terms()
        }),
    ];

    for (case, terms) in cases {
        let setup = Setup::new();

        assert_eq!(
            setup.construct(&terms(&setup)),
            Err(refused_construction()),
            "{case}"
        );
    }
}

fn refused_construction() -> Error {
    Error::from_type_and_code(ScErrorType::Context, ScErrorCode::InvalidAction)
}
