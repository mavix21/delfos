use std::cell::Cell;

use market::{Market, MarketClient, MarketError, Outcome, Pool, Position, Resolution, State};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{xdr, Address, Env, IntoVal, InvokeError, Val, Vec};

use crate::fixture::{deploy_usdc, register_market, rules_hash, testnet, CUTOFF, FEE_BPS};
use crate::signing::{invocation, Signer};

const PROVIDER_SEED: u8 = 100;
pub const LIQUIDITY: i128 = 100;
const SIGNATURE_EXPIRATION: u32 = 3_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    Market(MarketError),
    Contract(u32),
    Host,
}

pub fn refused<T>(error: MarketError) -> Result<T, Failure> {
    Err(Failure::Market(error))
}

pub fn decoded<T, E: core::fmt::Debug>(
    result: Result<Result<T, E>, Result<MarketError, InvokeError>>,
) -> Result<T, Failure> {
    match result {
        Ok(value) => Ok(value.expect("a decodable return value")),
        Err(Ok(error)) => Err(Failure::Market(error)),
        Err(Err(InvokeError::Contract(code))) => Err(Failure::Contract(code)),
        Err(Err(InvokeError::Abort)) => Err(Failure::Host),
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Order {
    pub outcome: Outcome,
    pub size: i128,
    pub min_out: i128,
    pub expires_at: u64,
}

impl Order {
    pub fn new(outcome: Outcome, size: i128) -> Self {
        Self {
            outcome,
            size,
            min_out: 1,
            expires_at: CUTOFF,
        }
    }
}

pub struct World {
    pub env: Env,
    pub usdc: Address,
    pub market: Address,
    pub issuer: Signer,
    pub provider: Signer,
    nonce: Cell<i64>,
}

impl World {
    pub fn new() -> Self {
        Self::in_env(testnet(), None)
    }

    pub fn unseeded() -> Self {
        Self::deployed(testnet(), None, FEE_BPS)
    }

    pub fn in_env(env: Env, resolver: Option<Address>) -> Self {
        Self::seeded(env, resolver, FEE_BPS, LIQUIDITY)
    }

    pub fn seeded(env: Env, resolver: Option<Address>, fee_bps: u32, liquidity: i128) -> Self {
        let world = Self::deployed(env, resolver, fee_bps);

        world.mint(&world.provider.address, liquidity);
        assert_eq!(world.seed(liquidity), Ok(()));

        world
    }

    pub fn listed_at(env: Env, market: &Address, fee_bps: u32, liquidity: i128) -> Self {
        let world = Self::registered(env, |env, provider| {
            let terms = (rules_hash(env), CUTOFF, None::<Address>, provider, fee_bps);

            env.register_at(market, Market, terms)
        });

        world.mint(&world.provider.address, liquidity);
        assert_eq!(world.seed(liquidity), Ok(()));

        world
    }

    fn deployed(env: Env, resolver: Option<Address>, fee_bps: u32) -> Self {
        Self::registered(env, |env, provider| {
            register_market(env, resolver, &provider, fee_bps)
        })
    }

    fn registered(env: Env, register: impl FnOnce(&Env, Address) -> Address) -> Self {
        let usdc = deploy_usdc(&env);
        let provider = Signer::contract(&env, PROVIDER_SEED);
        let market = register(&env, provider.address.clone());
        let issuer = Signer::issuer(&env);

        Self {
            env,
            usdc,
            market,
            issuer,
            provider,
            nonce: Cell::new(0),
        }
    }

    pub fn client(&self) -> MarketClient<'_> {
        MarketClient::new(&self.env, &self.market)
    }

    pub fn call(
        &self,
        contract: &Address,
        function: &str,
        args: Vec<Val>,
        calls: std::vec::Vec<xdr::SorobanAuthorizedInvocation>,
    ) -> xdr::SorobanAuthorizedInvocation {
        invocation(&self.env, contract, function, args, calls)
    }

    pub fn entry(
        &self,
        signer: &Signer,
        authorized: xdr::SorobanAuthorizedInvocation,
    ) -> xdr::SorobanAuthorizationEntry {
        self.nonce.set(self.nonce.get() + 1);

        signer.sign(self.nonce.get(), SIGNATURE_EXPIRATION, authorized)
    }

    pub fn sign(&self, signer: &Signer, authorized: xdr::SorobanAuthorizedInvocation) {
        self.env.set_auths(&[self.entry(signer, authorized)]);
    }

    pub fn impersonate(
        &self,
        signer: &Signer,
        owner: &Address,
        authorized: xdr::SorobanAuthorizedInvocation,
    ) {
        let mut entry = self.entry(signer, authorized);

        if let xdr::SorobanCredentials::Address(credentials) = &mut entry.credentials {
            credentials.address = owner.into();
        }

        self.env.set_auths(&[entry]);
    }

    pub fn unsigned(&self) {
        self.env.set_auths(&[]);
    }

    pub fn balance(&self, holder: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(holder)
    }

    pub fn mint(&self, to: &Address, amount: i128) {
        let args = (to.clone(), amount).into_val(&self.env);

        self.sign(
            &self.issuer,
            self.call(&self.usdc, "mint", args, std::vec![]),
        );
        StellarAssetClient::new(&self.env, &self.usdc).mint(to, &amount);
    }

    pub fn funded(&self, seed: u8, amount: i128) -> Signer {
        let signer = Signer::contract(&self.env, seed);

        self.mint(&signer.address, amount);

        signer
    }

    pub fn transfer_call(
        &self,
        from: &Address,
        to: &Address,
        amount: i128,
    ) -> xdr::SorobanAuthorizedInvocation {
        let args = (from.clone(), to.clone(), amount).into_val(&self.env);

        self.call(&self.usdc, "transfer", args, std::vec![])
    }

    pub fn donate(&self, from: &Signer, amount: i128) {
        self.sign(
            from,
            self.transfer_call(&from.address, &self.market, amount),
        );
        TokenClient::new(&self.env, &self.usdc).transfer(&from.address, &self.market, &amount);
    }

    pub fn seed_call(&self, amount: i128) -> xdr::SorobanAuthorizedInvocation {
        let args = (amount,).into_val(&self.env);
        let transfer = self.transfer_call(&self.provider.address, &self.market, amount.max(0));

        self.call(&self.market, "seed", args, std::vec![transfer])
    }

    pub fn seed(&self, amount: i128) -> Result<(), Failure> {
        self.sign(&self.provider, self.seed_call(amount));

        decoded(self.client().try_seed(&amount))
    }

    pub fn redeem_pool(&self) -> Result<i128, Failure> {
        self.unsigned();

        decoded(self.client().try_redeem_pool())
    }

    pub fn resolve_void(&self) {
        soroban_sdk::testutils::Ledger::set_timestamp(&self.env.ledger(), CUTOFF);
        self.unsigned();
        self.client().resolve(&Resolution::Void);
    }

    pub fn split_call(&self, owner: &Address, amount: i128) -> xdr::SorobanAuthorizedInvocation {
        let args = (owner.clone(), amount).into_val(&self.env);

        self.call(
            &self.market,
            "split",
            args,
            std::vec![self.transfer_call(owner, &self.market, amount)],
        )
    }

    pub fn split(&self, owner: &Signer, amount: i128) -> Result<(), Failure> {
        self.sign(owner, self.split_call(&owner.address, amount));

        decoded(self.client().try_split(&owner.address, &amount))
    }

    pub fn merge_call(&self, owner: &Address, amount: i128) -> xdr::SorobanAuthorizedInvocation {
        let args = (owner.clone(), amount).into_val(&self.env);

        self.call(&self.market, "merge", args, std::vec![])
    }

    pub fn merge(&self, owner: &Signer, amount: i128) -> Result<(), Failure> {
        self.sign(owner, self.merge_call(&owner.address, amount));

        decoded(self.client().try_merge(&owner.address, &amount))
    }

    pub fn buy_call(&self, owner: &Address, order: Order) -> xdr::SorobanAuthorizedInvocation {
        let args = (
            owner.clone(),
            order.outcome,
            order.size,
            order.min_out,
            order.expires_at,
        )
            .into_val(&self.env);
        let transfer = self.transfer_call(owner, &self.market, order.size.max(0));

        self.call(&self.market, "buy", args, std::vec![transfer])
    }

    pub fn buy(&self, owner: &Signer, order: Order) -> Result<u128, Failure> {
        self.sign(owner, self.buy_call(&owner.address, order));

        self.submit_buy(&owner.address, order)
    }

    pub fn submit_buy(&self, owner: &Address, order: Order) -> Result<u128, Failure> {
        decoded(self.client().try_buy(
            owner,
            &order.outcome,
            &order.size,
            &order.min_out,
            &order.expires_at,
        ))
    }

    pub fn sell_call(&self, owner: &Address, order: Order) -> xdr::SorobanAuthorizedInvocation {
        let args = (
            owner.clone(),
            order.outcome,
            order.size,
            order.min_out,
            order.expires_at,
        )
            .into_val(&self.env);

        self.call(&self.market, "sell", args, std::vec![])
    }

    pub fn sell(&self, owner: &Signer, order: Order) -> Result<i128, Failure> {
        self.sign(owner, self.sell_call(&owner.address, order));

        self.submit_sell(&owner.address, order)
    }

    pub fn submit_sell(&self, owner: &Address, order: Order) -> Result<i128, Failure> {
        decoded(self.client().try_sell(
            owner,
            &order.outcome,
            &order.size,
            &order.min_out,
            &order.expires_at,
        ))
    }

    pub fn books(&self, owner: &Signer) -> (State, Pool, Position, i128, i128) {
        (
            self.client().state(),
            self.client().pool(),
            self.client().position(&owner.address),
            self.balance(&self.market),
            self.balance(&owner.address),
        )
    }

    pub fn set_authorized(&self, holder: &Address, authorized: bool) {
        let args = (holder.clone(), authorized).into_val(&self.env);

        self.sign(
            &self.issuer,
            self.call(&self.usdc, "set_authorized", args, std::vec![]),
        );
        StellarAssetClient::new(&self.env, &self.usdc).set_authorized(holder, &authorized);
    }

    pub fn claw_back(&self, holder: &Address, amount: i128) {
        let args = (holder.clone(), amount).into_val(&self.env);

        self.sign(
            &self.issuer,
            self.call(&self.usdc, "clawback", args, std::vec![]),
        );
        StellarAssetClient::new(&self.env, &self.usdc).clawback(holder, &amount);
    }

    pub fn redeem(&self, owner: &Signer) -> Result<i128, Failure> {
        let args = (owner.address.clone(),).into_val(&self.env);

        self.sign(owner, self.call(&self.market, "redeem", args, std::vec![]));

        decoded(self.client().try_redeem(&owner.address))
    }

    pub fn redeem_for(&self, owner: &Address) -> Result<i128, Failure> {
        self.unsigned();

        decoded(self.client().try_redeem_for(owner))
    }
}
