use soroban_sdk::deploy::DeployerWithAddress;
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{
    contracttype, symbol_short, Address, BytesN, ContractExecutable, ContractExecutableRef, Env,
    Executable, IntoVal, Symbol,
};

use crate::config::Config;
use crate::error::FactoryError;
use crate::{events, storage};

const QUESTION: &str = "btc_higher_v1";
const MARKET_SALT: &str = "btc_market_v1";
const GRID: u64 = 300;
const ROUND_LENGTH: u64 = 300;
const OPENING_WINDOW: u64 = 90;
const CAPTURE_GRACE: u64 = 900;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Listing {
    pub question: Symbol,
    pub start: u64,
    pub cutoff: u64,
    pub resolver: Address,
    pub provider: Address,
    pub fee_bps: u32,
    pub rules_hash: BytesN<32>,
    pub amount: i128,
}

pub(crate) fn list_round(env: &Env, start: u64, amount: i128) -> Result<Address, FactoryError> {
    let config = storage::config(env)?;

    config.provider.require_auth();

    let cutoff = round_end(start).ok_or(FactoryError::InvalidStart)?;

    let deployer = deployment(env, start);

    if storage::is_listed(env, &deployer.deployed_address()) {
        return Err(FactoryError::AlreadyListed);
    }

    let now = env.ledger().timestamp();

    if now < start {
        return Err(FactoryError::TooEarly);
    }

    if now >= start + OPENING_WINDOW {
        return Err(FactoryError::WindowClosed);
    }

    if config.resolver.executable() != Some(Executable::Wasm(config.resolver_hash.clone())) {
        return Err(FactoryError::ResolverMismatch);
    }

    let listing = Listing::new(env, &config, start, cutoff, amount);
    let market = create(env, deployer, &listing);

    env.invoke_contract::<()>(
        &config.resolver,
        &symbol_short!("bind"),
        (market.clone(), start).into_val(env),
    );
    env.invoke_contract::<()>(&market, &symbol_short!("seed"), (amount,).into_val(env));

    storage::record(env, &market, start, amount)?;
    events::listed(env, market.clone(), listing);

    Ok(market)
}

pub(crate) fn market_at(env: &Env, start: u64) -> Option<Address> {
    let market = deployment(env, start).deployed_address();

    storage::is_listed(env, &market).then_some(market)
}

pub(crate) fn listing(env: &Env, market: &Address) -> Result<Listing, FactoryError> {
    let (start, amount) = storage::listing(env, market)?;
    let cutoff = round_end(start).ok_or(FactoryError::Invariant)?;

    Ok(Listing::new(
        env,
        &storage::config(env)?,
        start,
        cutoff,
        amount,
    ))
}

impl Listing {
    fn new(env: &Env, config: &Config, start: u64, cutoff: u64, amount: i128) -> Self {
        Self {
            question: Symbol::new(env, QUESTION),
            start,
            cutoff,
            resolver: config.resolver.clone(),
            provider: config.provider.clone(),
            fee_bps: config.fee_bps,
            rules_hash: rules_hash(env, config, start, cutoff),
            amount,
        }
    }
}

fn round_end(start: u64) -> Option<u64> {
    if start == 0 || !start.is_multiple_of(GRID) {
        return None;
    }

    let end = start.checked_add(ROUND_LENGTH)?;

    end.checked_add(CAPTURE_GRACE)?;

    Some(end)
}

fn rules_hash(env: &Env, config: &Config, start: u64, end: u64) -> BytesN<32> {
    let preimage = (
        Symbol::new(env, QUESTION),
        config.resolver.clone(),
        start,
        end,
        config.provider.clone(),
        config.fee_bps,
    )
        .to_xdr(env);

    env.crypto().sha256(&preimage).to_bytes()
}

fn deployment(env: &Env, start: u64) -> DeployerWithAddress {
    let salt = env
        .crypto()
        .sha256(&(Symbol::new(env, MARKET_SALT), start).to_xdr(env))
        .to_bytes();

    env.deployer().with_current_contract(salt)
}

fn create(env: &Env, deployer: DeployerWithAddress, listing: &Listing) -> Address {
    let shared_code = ContractExecutable::ExternalRef(ContractExecutableRef {
        owner: env.current_contract_address(),
        tag: storage::market_code_tag(env),
    });

    deployer.deploy_contract(
        shared_code,
        (
            listing.rules_hash.clone(),
            listing.cutoff,
            Some(listing.resolver.clone()),
            listing.provider.clone(),
            listing.fee_bps,
        ),
    )
}
