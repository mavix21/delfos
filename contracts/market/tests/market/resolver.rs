use market::{MarketClient, Resolution};
use soroban_sdk::{contract, contractimpl, Address, Env};

#[contract]
pub struct TestResolver;

#[contractimpl]
impl TestResolver {
    pub fn record(env: Env, market: Address, result: Resolution) {
        MarketClient::new(&env, &market).resolve(&result);
    }
}
