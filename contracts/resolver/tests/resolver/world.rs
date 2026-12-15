use std::cell::Cell;

use market::{MarketClient, Outcome};
use resolver::market::Resolution;
use resolver::{Finalized, Fixing, Reason, Resolver, ResolverClient, ResolverError};
use sha2::{Digest, Sha256};
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::{Events as _, Ledger as _};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::xdr::{self, Limits, WriteXdr};
use soroban_sdk::{Address, BytesN, Env, Event as _, IntoVal, InvokeError, Val, Vec, I256};

use crate::doubles::{Feeds, Round};
use crate::factory::{Listing, TestFactory, TestFactoryClient};
use crate::fixture::{deploy_usdc, testnet, CUTOFF, FEE_BPS, NOW};
use crate::signing::{invocation, Signer};

pub const START: u64 = NOW;
pub const END: u64 = CUTOFF;
pub const SEED: i128 = 2_500_000_000;
const PROVIDER_SEED: u8 = 100;
const SIGNATURE_EXPIRATION: u32 = 3_000_000;

pub fn refused<T, E>(
    result: Result<Result<T, E>, Result<ResolverError, InvokeError>>,
) -> Option<ResolverError> {
    result.err().map(|error| error.expect("a resolver error"))
}

pub struct World {
    pub env: Env,
    pub feeds: Feeds,
    pub resolver: Address,
    pub factory: Address,
    pub usdc: Address,
    pub provider: Signer,
    pub market_wasm: BytesN<32>,
    issuer: Signer,
    nonce: Cell<i64>,
}

impl World {
    pub fn new() -> Self {
        let env = testnet();
        let usdc = deploy_usdc(&env);
        let feeds = Feeds::install(&env);
        let factory = env.register(TestFactory, ());
        let provider = Signer::contract(&env, PROVIDER_SEED);
        let resolver = env.register(
            Resolver,
            (factory.clone(), provider.address.clone(), 300_u32),
        );
        let market_wasm = env.upload(market::Market);
        let issuer = Signer::issuer(&env);

        Self {
            env,
            feeds,
            resolver,
            factory,
            usdc,
            provider,
            market_wasm,
            issuer,
            nonce: Cell::new(0),
        }
    }

    pub fn client(&self) -> ResolverClient<'_> {
        ResolverClient::new(&self.env, &self.resolver)
    }

    pub fn at(&self, now: u64) {
        self.env.ledger().set_timestamp(now);
    }

    pub fn primary(&self, at: u64, cents: i128) {
        self.feeds.primary(at, cents * 1_000_000_000_000, at);
    }

    pub fn redstone(&self, raw: u128, package_timestamp: u64) {
        let written = self.env.ledger().timestamp() * 1_000;

        self.feeds
            .redstone_record(raw, package_timestamp, package_timestamp.min(written));
    }

    pub fn chainlink(&self, units: i128, timestamp: u64) {
        self.feeds.chainlink(&Round {
            answer: I256::from_i128(&self.env, units),
            round_id: 7,
            timestamp,
        });
    }

    pub fn agreeing_checks(&self, at: u64) {
        self.redstone(10_000_000_000, at * 1_000);
        self.chainlink(100 * 1_000_000_000_000_000_000, at);
    }

    pub fn fix(&self, at: u64) -> Fixing {
        self.client().fix(&at)
    }
}

impl World {
    pub fn call(
        &self,
        contract: &Address,
        function: &str,
        args: Vec<Val>,
        calls: std::vec::Vec<xdr::SorobanAuthorizedInvocation>,
    ) -> xdr::SorobanAuthorizedInvocation {
        invocation(&self.env, contract, function, args, calls)
    }

    pub fn sign(&self, signer: &Signer, authorized: xdr::SorobanAuthorizedInvocation) {
        self.nonce.set(self.nonce.get() + 1);
        self.env
            .set_auths(&[signer.sign(self.nonce.get(), SIGNATURE_EXPIRATION, authorized)]);
    }

    pub fn unsigned(&self) {
        self.env.set_auths(&[]);
    }

    pub fn mint(&self, to: &Address, amount: i128) {
        let args = (to.clone(), amount).into_val(&self.env);

        self.sign(
            &self.issuer,
            self.call(&self.usdc, "mint", args, std::vec![]),
        );
        StellarAssetClient::new(&self.env, &self.usdc).mint(to, &amount);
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

    pub fn open(&self, at: u64, cents: i128) {
        self.at(at + 5);
        self.primary(at, cents);
        self.agreeing_checks(at);
        self.fix(at);
    }

    pub fn rules_hash(&self, start: u64, provider: &Address, fee_bps: u32) -> BytesN<32> {
        let preimage = xdr::ScVal::Vec(Some(
            std::vec![
                xdr::ScVal::Symbol("btc_higher_v1".try_into().unwrap()),
                xdr::ScVal::Address((&self.resolver).into()),
                xdr::ScVal::U64(start),
                xdr::ScVal::U64(start + 300),
                xdr::ScVal::Address(provider.into()),
                xdr::ScVal::U32(fee_bps),
            ]
            .try_into()
            .unwrap(),
        ));
        let digest = Sha256::digest(preimage.to_xdr(Limits::none()).unwrap()).into();

        BytesN::from_array(&self.env, &digest)
    }

    pub fn listing(&self, start: u64) -> Listing {
        Listing {
            resolver: self.resolver.clone(),
            rules_hash: self.rules_hash(start, &self.provider.address, FEE_BPS),
            start,
            provider: self.provider.address.clone(),
            fee_bps: FEE_BPS,
            seed: SEED,
        }
    }

    pub fn predicted_market(&self, salt: u8) -> Address {
        self.env
            .deployer()
            .with_address(
                self.factory.clone(),
                BytesN::from_array(&self.env, &[salt; 32]),
            )
            .deployed_address()
    }

    pub fn list(&self, salt: u8, listing: &Listing) -> Result<Address, soroban_sdk::Error> {
        let market = self.predicted_market(salt);
        let salt = BytesN::from_array(&self.env, &[salt; 32]);
        let args = (self.market_wasm.clone(), salt.clone(), listing.clone()).into_val(&self.env);
        let seed_args = (listing.seed,).into_val(&self.env);
        let seed = self.call(
            &market,
            "seed",
            seed_args,
            std::vec![self.transfer_call(&listing.provider, &market, listing.seed)],
        );

        self.sign(
            &self.provider,
            self.call(&self.factory, "list", args, std::vec![seed]),
        );

        TestFactoryClient::new(&self.env, &self.factory)
            .try_list(&self.market_wasm, &salt, listing)
            .map(|listed| listed.expect("an address"))
            .map_err(|error| error.expect("a host or contract error"))
    }

    pub fn market(&self, market: &Address) -> MarketClient<'_> {
        MarketClient::new(&self.env, market)
    }
}

impl World {
    pub fn trader(&self, seed: u8, amount: i128) -> Signer {
        let signer = Signer::contract(&self.env, seed);

        self.mint(&signer.address, amount);

        signer
    }

    pub fn seed(&self, market: &Address, amount: i128) {
        let args = (amount,).into_val(&self.env);
        let transfer = self.transfer_call(&self.provider.address, market, amount);

        self.sign(
            &self.provider,
            self.call(market, "seed", args, std::vec![transfer]),
        );
        self.market(market).seed(&amount);
    }

    pub fn buy(&self, market: &Address, owner: &Signer, outcome: Outcome, size: i128) -> u128 {
        let expires_at = self.env.ledger().timestamp() + 30;
        let args = (owner.address.clone(), outcome, size, 1_i128, expires_at).into_val(&self.env);
        let transfer = self.transfer_call(&owner.address, market, size);

        self.sign(owner, self.call(market, "buy", args, std::vec![transfer]));

        self.market(market)
            .buy(&owner.address, &outcome, &size, &1, &expires_at)
    }
}

impl World {
    pub fn listed_round(&self, salt: u8, start: u64) -> Address {
        self.open(start, 10_000);
        self.mint(&self.provider.address, SEED);

        self.list(salt, &self.listing(start))
            .expect("a listed round")
    }

    pub fn closes_at(&self, end: u64, cents: i128) {
        self.at(end + 5);
        self.primary(end, cents);
        self.agreeing_checks(end);
    }

    pub fn balance(&self, holder: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(holder)
    }

    pub fn resolve(&self, market: &Address) -> Result<Resolution, Option<ResolverError>> {
        self.unsigned();

        self.client()
            .try_resolve(market)
            .map(|resolved| resolved.expect("a resolution"))
            .map_err(|error| error.ok())
    }
}

impl World {
    pub fn assert_finalized(&self, market: &Address, result: Resolution, reason: Reason) {
        let events = self.env.events().all().filter_by_contract(&self.resolver);
        let announced = Finalized {
            market: market.clone(),
            start: START,
            end: END,
            result,
            reason,
        };

        assert_eq!(
            events.events().last(),
            Some(&announced.to_xdr(&self.env, &self.resolver)),
            "{reason:?}"
        );
    }
}

pub fn renewed_records(world: &World) -> usize {
    world.env.as_contract(&world.resolver, || {
        let persistent = world.env.storage().persistent();
        let max_ttl = world.env.storage().max_ttl();
        let lifetimes: std::vec::Vec<u32> = persistent
            .all()
            .keys()
            .iter()
            .filter(|key| persistent.has(key))
            .map(|key: Val| persistent.get_ttl(&key))
            .collect();

        assert_eq!(world.env.storage().instance().get_ttl(), max_ttl);
        assert!(lifetimes.iter().all(|ttl| *ttl == max_ttl), "{lifetimes:?}");

        lifetimes.len()
    })
}
