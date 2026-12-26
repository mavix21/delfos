use std::cell::Cell;
use std::rc::Rc;

use factory::{Config, FactoryError, MarketFactory, MarketFactoryClient};
use market::MarketClient;
use resolver::ResolverClient;
use sha2::{Digest, Sha256};
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::xdr::{self, Limits, WriteXdr};
use soroban_sdk::{Address, BytesN, Env, IntoVal, InvokeError, Val, I256};

use crate::fixture::{deploy_usdc, issuer_id, testnet, Deployer, DeployerClient, FEE_BPS, NOW};
use crate::resolver_tests::doubles::{Feeds, Round};
use crate::signing::{invocation, LedgerEntry, Signer};

pub const START: u64 = NOW;
pub const SEED: i128 = 2_500_000_000;
const PROVIDER_SEED: u8 = 100;
const RESOLVER_SALT: [u8; 32] = [42; 32];
const FACTORY_SALT: [u8; 32] = [7; 32];
const SIGNATURE_LEDGERS: u32 = 100;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Contract(u32),
    Host,
}

impl From<FactoryError> for Refusal {
    fn from(error: FactoryError) -> Self {
        Self::Contract(error as u32)
    }
}

fn from_invoke(error: InvokeError) -> Refusal {
    match error {
        InvokeError::Contract(code) => Refusal::Contract(code),
        InvokeError::Abort => Refusal::Host,
    }
}

#[derive(Clone, Copy)]
pub enum Code {
    Native,
    Compiled,
}

pub struct Setup {
    pub env: Env,
    pub feeds: Feeds,
    pub usdc: Address,
    pub provider: Signer,
    pub issuer: Signer,
    pub deployer: Address,
    pub market_hash: BytesN<32>,
    pub resolver_hash: BytesN<32>,
    pub factory_hash: BytesN<32>,
    pub resolver: Address,
}

impl Setup {
    pub fn new() -> Self {
        Self::running(Code::Native)
    }

    pub fn running(code: Code) -> Self {
        let env = testnet();
        let usdc = deploy_usdc(&env);
        let feeds = Feeds::install(&env);
        let provider = Signer::classic(&env, PROVIDER_SEED);

        add_entry(&env, provider.account_entry());
        add_entry(&env, trustline_entry(&provider.address));

        let deployer = env.register(Deployer, ());
        let resolver = env
            .deployer()
            .with_address(deployer.clone(), BytesN::from_array(&env, &RESOLVER_SALT))
            .deployed_address();

        let (market_hash, resolver_hash, factory_hash) = match code {
            Code::Native => (
                env.upload(market::Market),
                env.upload(resolver::Resolver),
                env.upload(MarketFactory),
            ),
            Code::Compiled => (
                upload_release(&env, "market"),
                upload_release(&env, "resolver"),
                upload_release(&env, "factory"),
            ),
        };

        Self {
            market_hash,
            resolver_hash,
            factory_hash,
            issuer: Signer::issuer(&env),
            env,
            feeds,
            usdc,
            provider,
            deployer,
            resolver,
        }
    }

    pub fn terms(&self) -> Config {
        Config {
            provider: self.provider.address.clone(),
            resolver: self.resolver.clone(),
            resolver_hash: self.resolver_hash.clone(),
            market_hash: self.market_hash.clone(),
            fee_bps: FEE_BPS,
        }
    }

    pub fn construct(&self, terms: &Config) -> Result<Address, soroban_sdk::Error> {
        let args = (
            terms.provider.clone(),
            terms.resolver.clone(),
            terms.resolver_hash.clone(),
            terms.market_hash.clone(),
            terms.fee_bps,
        )
            .into_val(&self.env);

        DeployerClient::new(&self.env, &self.deployer)
            .try_deploy(
                &self.factory_hash,
                &BytesN::from_array(&self.env, &FACTORY_SALT),
                &args,
            )
            .map(|created| created.expect("an address"))
            .map_err(|error| error.expect("a host error"))
    }

    pub fn deploy_resolver(&self, factory: &Address) -> Address {
        let args = (factory.clone(), self.provider.address.clone(), 300_u32).into_val(&self.env);

        DeployerClient::new(&self.env, &self.deployer).deploy(
            &self.resolver_hash,
            &BytesN::from_array(&self.env, &RESOLVER_SALT),
            &args,
        )
    }
}

pub struct World {
    pub env: Env,
    pub feeds: Feeds,
    pub usdc: Address,
    pub provider: Signer,
    pub market_hash: BytesN<32>,
    pub resolver_hash: BytesN<32>,
    pub resolver: Address,
    pub factory: Address,
    issuer: Signer,
    nonce: Cell<i64>,
}

impl World {
    pub fn new() -> Self {
        Self::with(Setup::terms, |_, factory| factory.clone())
    }

    pub fn compiled() -> Self {
        Self::deployed(
            Setup::running(Code::Compiled),
            Setup::terms,
            |_, factory| factory.clone(),
        )
    }

    pub fn with(
        terms: impl FnOnce(&Setup) -> Config,
        resolver_factory: impl FnOnce(&Setup, &Address) -> Address,
    ) -> Self {
        Self::deployed(Setup::new(), terms, resolver_factory)
    }

    fn deployed(
        setup: Setup,
        terms: impl FnOnce(&Setup) -> Config,
        resolver_factory: impl FnOnce(&Setup, &Address) -> Address,
    ) -> Self {
        let factory = setup.construct(&terms(&setup)).expect("a factory");

        setup.deploy_resolver(&resolver_factory(&setup, &factory));

        Self {
            env: setup.env,
            feeds: setup.feeds,
            usdc: setup.usdc,
            provider: setup.provider,
            market_hash: setup.market_hash,
            resolver_hash: setup.resolver_hash,
            resolver: setup.resolver,
            factory,
            issuer: setup.issuer,
            nonce: Cell::new(0),
        }
    }

    pub fn client(&self) -> MarketFactoryClient<'_> {
        MarketFactoryClient::new(&self.env, &self.factory)
    }

    pub fn resolver(&self) -> ResolverClient<'_> {
        ResolverClient::new(&self.env, &self.resolver)
    }

    pub fn market(&self, market: &Address) -> MarketClient<'_> {
        MarketClient::new(&self.env, market)
    }

    pub fn at(&self, now: u64) {
        self.env.ledger().set_timestamp(now);
    }

    pub fn balance(&self, holder: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(holder)
    }
}

impl World {
    pub fn fixing(&self, at: u64, cents: i128) {
        self.checked_fixing(at, cents, cents);
    }

    pub fn checked_fixing(&self, at: u64, cents: i128, check_cents: i128) {
        self.quote(at, cents, check_cents);
        self.env.set_auths(&[]);
        self.resolver().fix(&at);
    }

    pub fn quote(&self, at: u64, cents: i128, check_cents: i128) {
        self.feeds.primary(at, cents * 1_000_000_000_000, at);
        self.feeds
            .redstone_record(check_cents as u128 * 1_000_000, at * 1_000, at * 1_000);
        self.feeds.chainlink(&Round {
            answer: I256::from_i128(&self.env, check_cents * 10_000_000_000_000_000),
            round_id: 7,
            timestamp: at,
        });
    }

    pub fn open(&self, at: u64) {
        self.at(at + 5);
        self.fixing(at, 10_000);
    }
}

impl World {
    pub fn sign(&self, signer: &Signer, authorized: xdr::SorobanAuthorizedInvocation) {
        let expiration_ledger = self.env.ledger().sequence() + SIGNATURE_LEDGERS;

        self.nonce.set(self.nonce.get() + 1);
        self.env
            .set_auths(&[signer.sign(self.nonce.get(), expiration_ledger, authorized)]);
    }

    pub fn call(
        &self,
        contract: &Address,
        function: &str,
        args: soroban_sdk::Vec<Val>,
        calls: std::vec::Vec<xdr::SorobanAuthorizedInvocation>,
    ) -> xdr::SorobanAuthorizedInvocation {
        invocation(&self.env, contract, function, args, calls)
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

    pub fn mint(&self, to: &Address, amount: i128) {
        let args = (to.clone(), amount).into_val(&self.env);

        self.sign(
            &self.issuer,
            self.call(&self.usdc, "mint", args, std::vec![]),
        );
        StellarAssetClient::new(&self.env, &self.usdc).mint(to, &amount);
    }

    pub fn listing_call(&self, start: u64, amount: i128) -> xdr::SorobanAuthorizedInvocation {
        let market = self.predicted(start);
        let provider = &self.provider.address;
        let seed = self.call(
            &market,
            "seed",
            (amount,).into_val(&self.env),
            std::vec![self.transfer_call(provider, &market, amount)],
        );

        self.call(
            &self.factory,
            "list_round",
            (start, amount).into_val(&self.env),
            std::vec![seed],
        )
    }

    pub fn submit(&self, start: u64, amount: i128) -> Result<Address, Refusal> {
        self.client()
            .try_list_round(&start, &amount)
            .map(|listed| listed.expect("an address"))
            .map_err(|error| error.map_or_else(from_invoke, Refusal::from))
    }

    pub fn list(&self, start: u64, amount: i128) -> Result<Address, Refusal> {
        self.sign(&self.provider, self.listing_call(start, amount));
        self.submit(start, amount)
    }

    pub fn listed(&self, start: u64) -> Address {
        self.open(start);
        self.mint(&self.provider.address, SEED);

        self.list(start, SEED).expect("a listed round")
    }
}

impl World {
    pub fn predicted(&self, start: u64) -> Address {
        let preimage = xdr::ScVal::Vec(Some(
            std::vec![symbol("btc_market_v1"), xdr::ScVal::U64(start)]
                .try_into()
                .unwrap(),
        ));

        self.env
            .deployer()
            .with_address(self.factory.clone(), self.digest(&preimage))
            .deployed_address()
    }

    fn digest(&self, value: &xdr::ScVal) -> BytesN<32> {
        let digest = Sha256::digest(value.to_xdr(Limits::none()).unwrap()).into();

        BytesN::from_array(&self.env, &digest)
    }
}

fn symbol(value: &str) -> xdr::ScVal {
    xdr::ScVal::Symbol(value.try_into().unwrap())
}

fn upload_release(env: &Env, contract: &str) -> BytesN<32> {
    let path = std::format!("{}/../dist/{contract}.wasm", env!("CARGO_MANIFEST_DIR"));
    let wasm = std::fs::read(&path).expect("a release build in contracts/dist");

    env.deployer().upload_contract_wasm(wasm.as_slice())
}

fn add_entry(env: &Env, (key, (entry, live_until)): LedgerEntry) {
    env.host()
        .add_ledger_entry(&Rc::new(*key), &Rc::new(*entry), live_until)
        .unwrap();
}

fn trustline_entry(holder: &Address) -> LedgerEntry {
    let xdr::ScAddress::Account(account_id) = xdr::ScAddress::from(holder) else {
        panic!("a classic holder");
    };
    let asset = xdr::TrustLineAsset::CreditAlphanum4(xdr::AlphaNum4 {
        asset_code: xdr::AssetCode4(*b"USDC"),
        issuer: issuer_id(),
    });
    let authorized = 1;
    let entry = xdr::LedgerEntry {
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
        data: xdr::LedgerEntryData::Trustline(xdr::TrustLineEntry {
            account_id: account_id.clone(),
            asset: asset.clone(),
            balance: 0,
            limit: i64::MAX,
            flags: authorized,
            ext: xdr::TrustLineEntryExt::V0,
        }),
    };
    let key = xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine { account_id, asset });

    (key.into(), (entry.into(), None))
}

impl World {
    pub fn football() -> (Self, Signer) {
        let setup = Setup::running(Code::Compiled);
        let env = &setup.env;
        let arbiter = Signer::classic(env, 99);
        add_entry(env, arbiter.account_entry());
        let resolver_hash = upload_release(env, "event_resolver");
        let factory_hash = upload_release(env, "event_factory");
        let deploy = DeployerClient::new(env, &setup.deployer);
        let factory = deploy.deploy(
            &factory_hash,
            &BytesN::from_array(env, &FACTORY_SALT),
            &(
                setup.provider.address.clone(),
                setup.resolver.clone(),
                resolver_hash.clone(),
                setup.market_hash.clone(),
                FEE_BPS,
                arbiter.address.clone(),
            )
                .into_val(env),
        );
        deploy.deploy(
            &resolver_hash,
            &BytesN::from_array(env, &RESOLVER_SALT),
            &(factory.clone(),).into_val(env),
        );
        (
            Self {
                env: setup.env,
                feeds: setup.feeds,
                usdc: setup.usdc,
                provider: setup.provider,
                market_hash: setup.market_hash,
                resolver_hash,
                resolver: setup.resolver,
                factory,
                issuer: setup.issuer,
                nonce: Cell::new(0),
            },
            arbiter,
        )
    }
}
