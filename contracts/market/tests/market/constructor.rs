use market::{Config, Created, Finality, Market, MarketClient, Pool, Position, State, MAX_FEE_BPS};
use soroban_sdk::testutils::{storage::Instance as _, Address as _, Events as _, Ledger as _};
use soroban_sdk::xdr::{ScErrorCode, ScErrorType};
use soroban_sdk::{
    map, symbol_short, vec, Address, BytesN, Env, Event as _, IntoVal, Map, Symbol, Val,
};

use crate::fixture::{
    deploy_usdc, register_market, rules_hash, testnet, Deployer, DeployerClient, CUTOFF, FEE_BPS,
    NOW, USDC_ISSUER, USDC_SAC,
};

#[test]
fn creates_an_empty_market_with_immutable_config() {
    let env = testnet();
    let usdc = deploy_usdc(&env);
    let resolver = env.register(Deployer, ());
    let provider = Address::generate(&env);
    let id = register_market(&env, Some(resolver.clone()), &provider, FEE_BPS);

    let created = env.events().all().filter_by_contract(&id);
    let expected = Created {
        rules_hash: rules_hash(&env),
        cutoff: CUTOFF,
        resolver: Some(resolver.clone()),
        usdc: usdc.clone(),
        provider: provider.clone(),
        fee_bps: FEE_BPS,
    };
    let client = MarketClient::new(&env, &id);

    assert_eq!(created, std::vec![expected.to_xdr(&env, &id)]);
    assert_eq!(
        client.config(),
        Config {
            rules_hash: rules_hash(&env),
            cutoff: CUTOFF,
            resolver: Some(resolver),
            usdc,
            provider,
            fee_bps: FEE_BPS,
        }
    );
    assert_eq!(client.pool(), Pool::Empty);
    assert_eq!(client.state(), State::default());
    assert_eq!(client.state().finality, Finality::Open);
    assert_eq!(
        client.position(&Address::generate(&env)),
        Position::default()
    );
    env.as_contract(&id, || {
        assert_eq!(env.storage().instance().get_ttl(), env.storage().max_ttl());
    });
}

#[derive(Clone, Copy, Debug)]
enum Creation {
    Valid,
    FreeTrading,
    HighestFee,
    ExcessiveFee,
    OwnProvider,
    AssetProvider,
    IssuerProvider,
    CutoffNow,
    CutoffPast,
    EmptyRules,
    OtherNetwork,
    MissingAsset,
    ImpostorAsset,
    AccountResolver,
    UndeployedResolver,
    AssetResolver,
    OwnResolver,
}

#[test]
fn rejects_invalid_creation() {
    for case in [Creation::Valid, Creation::FreeTrading, Creation::HighestFee] {
        assert!(matches!(attempt(&testnet(), case), Ok(Ok(_))), "{case:?}");
    }

    for case in [
        Creation::ExcessiveFee,
        Creation::OwnProvider,
        Creation::AssetProvider,
        Creation::IssuerProvider,
        Creation::CutoffNow,
        Creation::CutoffPast,
        Creation::EmptyRules,
        Creation::OtherNetwork,
        Creation::MissingAsset,
        Creation::ImpostorAsset,
        Creation::AccountResolver,
        Creation::UndeployedResolver,
        Creation::AssetResolver,
        Creation::OwnResolver,
    ] {
        let env = testnet();

        assert_eq!(
            attempt(&env, case),
            Err(Ok(soroban_sdk::Error::from_type_and_code(
                ScErrorType::Context,
                ScErrorCode::InvalidAction,
            ))),
            "{case:?}"
        );
    }
}

fn attempt(
    env: &Env,
    case: Creation,
) -> Result<
    Result<Address, soroban_sdk::ConversionError>,
    Result<soroban_sdk::Error, soroban_sdk::InvokeError>,
> {
    match case {
        Creation::MissingAsset => {}
        Creation::ImpostorAsset => {
            env.register_at(&Address::from_str(env, USDC_SAC), Deployer, ());
        }
        _ => {
            deploy_usdc(env);
        }
    }

    if matches!(case, Creation::OtherNetwork) {
        env.ledger().set_network_id([1; 32]);
    }

    let factory = env.register(Deployer, ());
    let salt = BytesN::from_array(env, &[3; 32]);
    let own_address = env
        .deployer()
        .with_address(factory.clone(), salt.clone())
        .deployed_address();
    let resolver = match case {
        Creation::AccountResolver => Some(Address::from_str(env, USDC_ISSUER)),
        Creation::UndeployedResolver => Some(Address::generate(env)),
        Creation::AssetResolver => Some(Address::from_str(env, USDC_SAC)),
        Creation::OwnResolver => Some(own_address.clone()),
        _ => None,
    };
    let provider = match case {
        Creation::OwnProvider => own_address,
        Creation::AssetProvider => Address::from_str(env, USDC_SAC),
        Creation::IssuerProvider => Address::from_str(env, USDC_ISSUER),
        _ => Address::generate(env),
    };
    let fee_bps = match case {
        Creation::FreeTrading => 0,
        Creation::HighestFee => MAX_FEE_BPS,
        Creation::ExcessiveFee => MAX_FEE_BPS + 1,
        _ => FEE_BPS,
    };
    let cutoff = match case {
        Creation::CutoffNow => NOW,
        Creation::CutoffPast => NOW - 1,
        _ => CUTOFF,
    };
    let rules = match case {
        Creation::EmptyRules => BytesN::from_array(env, &[0; 32]),
        _ => rules_hash(env),
    };
    let wasm_hash = env.upload(Market);

    let terms = (rules, cutoff, resolver, provider, fee_bps).into_val(env);

    DeployerClient::new(env, &factory).try_deploy(&wasm_hash, &salt, &terms)
}

#[test]
fn the_void_only_fixture_announces_its_missing_resolver() {
    let env = testnet();
    let usdc = deploy_usdc(&env);
    let provider = Address::generate(&env);
    let id = register_market(&env, None, &provider, FEE_BPS);
    let data: Map<Symbol, Val> = map![
        &env,
        (symbol_short!("cutoff"), CUTOFF.into_val(&env)),
        (symbol_short!("fee_bps"), FEE_BPS.into_val(&env)),
        (symbol_short!("provider"), provider.to_val()),
        (symbol_short!("resolver"), ().into_val(&env)),
        (Symbol::new(&env, "rules_hash"), rules_hash(&env).to_val()),
        (symbol_short!("usdc"), usdc.to_val()),
    ];

    assert_eq!(
        env.events().all().filter_by_contract(&id),
        vec![
            &env,
            (
                id.clone(),
                (symbol_short!("created"),).into_val(&env),
                data.into_val(&env),
            )
        ]
    );
}
