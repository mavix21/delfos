#![no_std]

use event_terms::{Fixture, Rules, BOND, DEADLINE, WINDOW};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, symbol_short, xdr::ToXdr, Address, BytesN,
    ContractExecutable, ContractExecutableRef, Env, Executable, IntoVal, String, Symbol,
};

#[path = "../../factory/src/config.rs"]
mod config;
#[path = "../../factory/src/error.rs"]
mod error;

use config::Config;
use error::FactoryError;

#[contracttype]
#[derive(Clone)]
pub struct Terms {
    pub contracts: Config,
    pub arbiter: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct Listing {
    pub rules: Rules,
    pub amount: i128,
    pub rules_hash: BytesN<32>,
    pub start: u64,
}

#[contractevent]
pub struct Listed {
    #[topic]
    pub market: Address,
    #[topic]
    pub start: u64,
    pub listing: Listing,
}

fn tag(env: &Env) -> String {
    String::from_str(env, "market_v1")
}

#[contract]
pub struct EventFactory;

#[contractimpl]
impl EventFactory {
    pub fn __constructor(
        env: Env,
        provider: Address,
        resolver: Address,
        resolver_hash: BytesN<32>,
        market_hash: BytesN<32>,
        fee_bps: u32,
        arbiter: Address,
    ) -> Result<(), FactoryError> {
        let contracts = config::admitted(
            &env,
            provider,
            resolver,
            resolver_hash,
            market_hash,
            fee_bps,
        )?;
        if arbiter.executable() != Some(Executable::Account) || arbiter == contracts.provider {
            return Err(FactoryError::InvalidConfig);
        }
        env.executable_refs()
            .set(&tag(&env), &contracts.market_hash);
        env.storage()
            .instance()
            .set(&symbol_short!("terms"), &Terms { contracts, arbiter });
        Ok(())
    }

    pub fn terms(env: Env) -> Result<Terms, FactoryError> {
        env.storage()
            .instance()
            .get(&symbol_short!("terms"))
            .ok_or(FactoryError::Invariant)
    }

    pub fn list_match(env: Env, fixture: Fixture, amount: i128) -> Result<Address, FactoryError> {
        let Terms { contracts, arbiter } = Self::terms(env.clone())?;
        contracts.provider.require_auth();
        let start = env.ledger().timestamp();
        if fixture.id == 0
            || fixture.home == fixture.away
            || [&fixture.home, &fixture.away]
                .iter()
                .any(|name| !(1..=64).contains(&name.len()))
        {
            return Err(FactoryError::InvalidConfig);
        }
        let cutoff = fixture.kickoff;
        if cutoff <= start {
            return Err(FactoryError::WindowClosed);
        }
        if contracts.resolver.executable() != Some(Executable::Wasm(contracts.resolver_hash)) {
            return Err(FactoryError::ResolverMismatch);
        }
        let salt = env.crypto().sha256(&fixture.id.to_xdr(&env)).to_bytes();
        let deployer = env.deployer().with_current_contract(salt);
        if Self::is_market(env.clone(), deployer.deployed_address()) {
            return Err(FactoryError::AlreadyListed);
        }
        let rules = Rules {
            question: Symbol::new(&env, "pl_home_win_v1"),
            fixture,
            provider: contracts.provider,
            arbiter,
            resolver: contracts.resolver,
            fee_bps: contracts.fee_bps,
            bond: BOND,
            window: WINDOW,
            deadline: cutoff
                .checked_add(DEADLINE)
                .ok_or(FactoryError::InvalidStart)?,
        };
        let rules_hash = rules.hash(&env);
        let market = deployer.deploy_contract(
            ContractExecutable::ExternalRef(ContractExecutableRef {
                owner: env.current_contract_address(),
                tag: tag(&env),
            }),
            (
                rules_hash.clone(),
                cutoff,
                Some(rules.resolver.clone()),
                rules.provider.clone(),
                rules.fee_bps,
            ),
        );
        env.invoke_contract::<()>(
            &rules.resolver,
            &symbol_short!("bind"),
            (market.clone(), rules.clone()).into_val(&env),
        );
        env.invoke_contract::<()>(&market, &symbol_short!("seed"), (amount,).into_val(&env));
        let listing = Listing {
            rules,
            amount,
            rules_hash,
            start,
        };
        env.storage().persistent().set(&market, &listing);
        Listed {
            market: market.clone(),
            start,
            listing,
        }
        .publish(&env);
        Ok(market)
    }

    pub fn listing(env: Env, market: Address) -> Result<Listing, FactoryError> {
        env.storage()
            .persistent()
            .get(&market)
            .ok_or(FactoryError::NotListed)
    }

    pub fn is_market(env: Env, market: Address) -> bool {
        env.storage().persistent().has(&market)
    }
}
