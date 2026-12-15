use market::{MarketClient, Pool};
use resolver::ResolverClient;
use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, ContractExecutable, Env};

#[contracttype]
#[derive(Clone)]
pub struct Listing {
    pub resolver: Address,
    pub rules_hash: BytesN<32>,
    pub start: u64,
    pub provider: Address,
    pub fee_bps: u32,
    pub seed: i128,
}

#[contract]
pub struct TestFactory;

#[contractimpl]
impl TestFactory {
    pub fn list(env: Env, wasm_hash: BytesN<32>, salt: BytesN<32>, listing: Listing) -> Address {
        listing.provider.require_auth();

        let terms = (
            listing.rules_hash,
            listing.start + 300,
            Some(listing.resolver.clone()),
            listing.provider,
            listing.fee_bps,
        );
        let market = env
            .deployer()
            .with_current_contract(salt)
            .deploy_contract(ContractExecutable::Wasm(wasm_hash), terms);

        ResolverClient::new(&env, &listing.resolver).bind(&market, &listing.start);

        let pool = MarketClient::new(&env, &market);

        pool.seed(&listing.seed);
        assert!(matches!(pool.pool(), Pool::Funded(_)), "a funded pool");
        env.storage().persistent().set(&market, &true);

        market
    }

    pub fn bind(env: Env, resolver: Address, market: Address, start: u64) {
        ResolverClient::new(&env, &resolver).bind(&market, &start);
    }

    pub fn is_market(env: Env, market: Address) -> bool {
        env.storage().persistent().has(&market)
    }
}
