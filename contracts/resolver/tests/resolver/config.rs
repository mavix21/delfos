use resolver::{Config, Resolver, ResolverClient};
use soroban_sdk::testutils::storage::Instance as _;
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::xdr::{ScErrorCode, ScErrorType};
use soroban_sdk::{Address, BytesN, Env, IntoVal};

use crate::doubles::{CHAINLINK, REDSTONE, REFLECTOR};
use crate::fixture::{deploy_usdc, testnet, Deployer, DeployerClient, USDC_ISSUER, USDC_SAC};

#[derive(Clone, Copy, Debug, PartialEq)]
enum Creation {
    Valid,
    OtherNetwork,
    OwnFactory,
    AccountFactory,
    UndeployedFactory,
    AssetFactory,
    OwnProvider,
    AssetProvider,
    IssuerProvider,
    NoLength,
    FifteenMinutes,
}

fn attempt(env: &Env, case: Creation) -> Result<Address, soroban_sdk::Error> {
    let deployer = env.register(Deployer, ());
    let salt = BytesN::from_array(env, &[3; 32]);
    let own_address = env
        .deployer()
        .with_address(deployer.clone(), salt.clone())
        .deployed_address();

    if case == Creation::OtherNetwork {
        env.ledger().set_network_id([1; 32]);
    }

    let factory = match case {
        Creation::OwnFactory => own_address.clone(),
        Creation::AccountFactory => Address::from_str(env, USDC_ISSUER),
        Creation::UndeployedFactory => Address::generate(env),
        Creation::AssetFactory => deploy_usdc(env),
        _ => env.register(Deployer, ()),
    };
    let provider = match case {
        Creation::OwnProvider => own_address,
        Creation::AssetProvider => Address::from_str(env, USDC_SAC),
        Creation::IssuerProvider => Address::from_str(env, USDC_ISSUER),
        _ => Address::generate(env),
    };
    let length: u32 = match case {
        Creation::NoLength => 0,
        Creation::FifteenMinutes => 900,
        _ => 300,
    };
    let wasm_hash = env.upload(Resolver);
    let terms = (factory, provider, length).into_val(env);

    DeployerClient::new(env, &deployer)
        .try_deploy(&wasm_hash, &salt, &terms)
        .map(|deployed| deployed.expect("an address"))
        .map_err(|error| error.expect("a host error"))
}

#[test]
fn keeps_its_terms_and_pinned_sources_for_its_whole_life() {
    let env = testnet();
    let factory = env.register(Deployer, ());
    let provider = Address::generate(&env);
    let id = env.register(Resolver, (factory.clone(), provider.clone(), 300_u32));
    let feed = [
        0x01, 0xa0, 0xb4, 0xd9, 0x20, 0x00, 0x03, 0x32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ];

    assert_eq!(
        ResolverClient::new(&env, &id).config(),
        Config {
            factory,
            provider,
            length: 300,
            reflector: Address::from_str(&env, REFLECTOR),
            redstone: Address::from_str(&env, REDSTONE),
            chainlink: Address::from_str(&env, CHAINLINK),
            chainlink_feed: BytesN::from_array(&env, &feed),
            reflector_decimals: 14,
            redstone_decimals: 8,
            chainlink_decimals: 18,
            grid: 300,
            lookback: 300,
            band_bps: 150,
            opening_window: 90,
            capture_grace: 900,
        }
    );
    env.as_contract(&id, || {
        assert_eq!(env.storage().instance().get_ttl(), env.storage().max_ttl());
    });
}

#[test]
fn refuses_to_be_created_outside_its_terms() {
    assert_eq!(attempt(&testnet(), Creation::Valid).map(|_| ()), Ok(()));

    for case in [
        Creation::OtherNetwork,
        Creation::OwnFactory,
        Creation::AccountFactory,
        Creation::UndeployedFactory,
        Creation::AssetFactory,
        Creation::OwnProvider,
        Creation::AssetProvider,
        Creation::IssuerProvider,
        Creation::NoLength,
        Creation::FifteenMinutes,
    ] {
        assert_eq!(
            attempt(&testnet(), case),
            Err(soroban_sdk::Error::from_type_and_code(
                ScErrorType::Context,
                ScErrorCode::InvalidAction,
            )),
            "{case:?}"
        );
    }
}
