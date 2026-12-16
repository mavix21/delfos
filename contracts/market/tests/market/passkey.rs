use market::Outcome;
use serde_json::Value;
use soroban_sdk::xdr::{self, Limits, ReadXdr};
use soroban_sdk::{vec, Address, Bytes, BytesN, IntoVal, Map, Symbol, Val, Vec};

use crate::fixture::testnet;
use crate::world::{decoded, Failure, World};

const ACCOUNT_WASM: &[u8] = include_bytes!("../fixtures/stock-account.wasm");
const VERIFIER_WASM: &[u8] = include_bytes!("../fixtures/stock-webauthn-verifier.wasm");
const ACCOUNT_CODE: &str = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const VERIFIER_CODE: &str = "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76";
const SIGNED_TRADES: &str =
    include_str!("../../../../packages/account/src/fixtures/signed-trades.json");

const RELEASE_FEE_BPS: u32 = 100;
const HOUSE_LIQUIDITY: i128 = 1_000_000_000;

fn text<'a>(value: &'a Value, field: &str) -> &'a str {
    value[field].as_str().expect("a text field in the fixture")
}

fn units(value: &Value, field: &str) -> i128 {
    text(value, field)
        .parse()
        .expect("an amount in the fixture")
}

fn hex(value: &str) -> std::vec::Vec<u8> {
    (0..value.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&value[at..at + 2], 16).unwrap())
        .collect()
}

struct Trade {
    amount: i128,
    min_out: i128,
    expires_at: u64,
    fee: i128,
    entry: xdr::SorobanAuthorizationEntry,
}

impl Trade {
    fn read(fixture: &Value, action: &str) -> Self {
        let trade = &fixture["trades"][action];
        let intent = &trade["intent"];
        let entry = xdr::SorobanAuthorizationEntry::from_xdr_base64(
            text(trade, "authorization"),
            Limits::none(),
        )
        .expect("an authorization entry");

        Self {
            amount: units(intent, "amount"),
            min_out: units(intent, "minOut"),
            expires_at: u64::try_from(units(intent, "expiresAt")).unwrap(),
            fee: units(trade, "fee"),
            entry,
        }
    }
}

fn paying(invocation: &mut xdr::SorobanAuthorizedInvocation, amount: i128) {
    if let xdr::SorobanAuthorizedFunction::ContractFn(call) = &mut invocation.function {
        let mut args = call.args.to_vec();

        args[2] = xdr::ScVal::I128(xdr::Int128Parts {
            hi: 0,
            lo: u64::try_from(amount).unwrap(),
        });
        call.args = args.try_into().unwrap();
    }

    let mut payments = invocation.sub_invocations.to_vec();

    for payment in &mut payments {
        paying(payment, amount);
    }

    invocation.sub_invocations = payments.try_into().unwrap();
}

struct Account {
    world: World,
    owner: Address,
}

impl Account {
    fn funded() -> (Self, Value) {
        let fixture: Value = serde_json::from_str(SIGNED_TRADES).unwrap();
        let env = testnet();
        let market = Address::from_str(&env, text(&fixture, "market"));
        let world = World::listed_at(env, &market, RELEASE_FEE_BPS, HOUSE_LIQUIDITY);
        let env = &world.env;
        let verifier = Address::from_str(env, text(&fixture, "verifier"));
        let owner = Address::from_str(env, text(&fixture, "account"));
        let key_data = Bytes::from_slice(env, &hex(text(&fixture, "keyData")));
        let signer: Val = (Symbol::new(env, "External"), verifier.clone(), key_data).into_val(env);
        let signers: Vec<Val> = vec![env, signer];

        env.register_at(&verifier, VERIFIER_WASM, ());
        env.register_at(
            &owner,
            ACCOUNT_WASM,
            (signers, Map::<Address, Val>::new(env)),
        );

        for (wasm, code) in [(ACCOUNT_WASM, ACCOUNT_CODE), (VERIFIER_WASM, VERIFIER_CODE)] {
            let running = env
                .crypto()
                .sha256(&Bytes::from_slice(env, wasm))
                .to_bytes();

            assert_eq!(
                running,
                BytesN::from_array(env, &hex(code).try_into().unwrap())
            );
        }

        world.mint(&owner, 100_000_000);

        (Self { world, owner }, fixture)
    }

    fn buy(&self, trade: &Trade, amount: i128) -> Result<u128, Failure> {
        decoded(self.world.client().try_buy(
            &self.owner,
            &Outcome::Yes,
            &amount,
            &trade.min_out,
            &trade.expires_at,
        ))
    }

    fn sell(&self, trade: &Trade, amount: i128) -> Result<i128, Failure> {
        decoded(self.world.client().try_sell(
            &self.owner,
            &Outcome::Yes,
            &amount,
            &trade.min_out,
            &trade.expires_at,
        ))
    }

    fn authorize(&self, entry: &xdr::SorobanAuthorizationEntry) {
        self.world.env.set_auths(std::slice::from_ref(entry));
    }

    fn holdings(&self) -> (i128, u128) {
        (
            self.world.balance(&self.owner),
            self.world.client().position(&self.owner).yes,
        )
    }
}

#[test]
fn the_stock_account_accepts_each_owner_signed_trade_exactly_once() {
    let (account, fixture) = Account::funded();
    let buy = Trade::read(&fixture, "buy");
    let sell = Trade::read(&fixture, "sell");
    let quote = account.world.client().quote_buy(&Outcome::Yes, &buy.amount);

    assert_eq!(
        (quote.shares_out, quote.fee, quote.expires_at),
        (buy.min_out as u128, buy.fee as u128, buy.expires_at)
    );

    let before = account.holdings();
    let mut larger = buy.entry.clone();

    paying(&mut larger.root_invocation, buy.amount + 1);
    account.authorize(&larger);
    assert_eq!(account.buy(&buy, buy.amount + 1), Err(Failure::Host));
    assert_eq!(account.holdings(), before);

    account.authorize(&buy.entry);
    assert_eq!(account.buy(&buy, buy.amount), Ok(quote.shares_out));

    let bought = (before.0 - buy.amount, quote.shares_out);

    assert_eq!(account.holdings(), bought);

    account.authorize(&buy.entry);
    assert_eq!(account.buy(&buy, buy.amount), Err(Failure::Host));
    assert_eq!(account.holdings(), bought);

    let quote = account
        .world
        .client()
        .quote_sell(&Outcome::Yes, &sell.amount);

    assert_eq!(
        (quote.usdc_out, quote.fee, quote.expires_at),
        (sell.min_out as u128, sell.fee as u128, sell.expires_at)
    );

    let mut smaller = sell.entry.clone();

    paying(&mut smaller.root_invocation, sell.amount - 1);
    account.authorize(&smaller);
    assert_eq!(account.sell(&sell, sell.amount - 1), Err(Failure::Host));
    assert_eq!(account.holdings(), bought);

    account.authorize(&sell.entry);
    assert_eq!(account.sell(&sell, sell.amount), Ok(sell.min_out));

    let sold = (bought.0 + sell.min_out, bought.1 - sell.amount as u128);

    assert_eq!(account.holdings(), sold);

    account.authorize(&sell.entry);
    assert_eq!(account.sell(&sell, sell.amount), Err(Failure::Host));
    assert_eq!(account.holdings(), sold);
}
