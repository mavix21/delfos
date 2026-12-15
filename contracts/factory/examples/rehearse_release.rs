use std::rc::Rc;

use factory::MarketFactoryClient;
use resolver::{ChainlinkCheck, Fixing, RedStoneCheck, ResolverClient};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use soroban_env_host::fees::{
    compute_rent_write_fee_per_1kb, FeeConfiguration, RentWriteFeeConfiguration,
};
use soroban_sdk::testutils::{EnvTestConfig, Ledger as _, LedgerInfo};
use soroban_sdk::xdr::{self, Limits, ReadXdr};
use soroban_sdk::{Address, BytesN, Env};

const ROUND_LENGTH: u64 = 300;
const AFTER_BOUNDARY: u64 = 5;
const CODE_DIRECTORY: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../dist");

#[derive(Deserialize)]
struct Input {
    ledger: Ledger,
    entries: Vec<Entry>,
    rates: Rates,
    release: Release,
    close: u64,
}

#[derive(Deserialize)]
struct Ledger {
    passphrase: String,
    protocol_version: u32,
    sequence: u32,
    timestamp: u64,
    base_reserve: u32,
    min_temporary_ttl: u32,
    min_persistent_ttl: u32,
    max_entry_ttl: u32,
}

#[derive(Deserialize)]
struct Entry {
    key: String,
    value: String,
    live_until: Option<u32>,
}

#[derive(Deserialize)]
struct Release {
    deployer: String,
    factory_salt: String,
    resolver_salt: String,
    provider: String,
    usdc_issuer: String,
    seed: String,
    fee_bps: u32,
}

#[derive(Deserialize)]
struct Rates {
    per_instruction_increment: i64,
    per_disk_read_entry: i64,
    per_write_entry: i64,
    per_disk_read_1kb: i64,
    per_write_1kb: i64,
    per_historical_1kb: i64,
    per_event_1kb: i64,
    per_transaction_size_1kb: i64,
    state_bytes: i64,
    state_target_bytes: i64,
    rent_1kb_at_empty: i64,
    rent_1kb_at_target: i64,
    rent_growth_factor: u32,
    persistent_rent_denominator: i64,
    temporary_rent_denominator: i64,
}

#[derive(Serialize)]
struct Usage {
    instructions: i64,
    memory_bytes: i64,
    disk_read_entries: u32,
    footprint_entries: u32,
    write_entries: u32,
    disk_read_bytes: u32,
    write_bytes: u32,
    event_bytes: u32,
    fee_stroops: i64,
}

#[derive(Serialize)]
struct ResolverPins {
    reflector: String,
    redstone: String,
    chainlink: String,
    chainlink_feed: String,
    reflector_decimals: u32,
    redstone_decimals: u32,
    chainlink_decimals: u32,
}

#[derive(Serialize)]
struct Output {
    factory: String,
    resolver: String,
    pins: ResolverPins,
    opening_checks: [String; 2],
    closing_checks: [String; 2],
    resolution_result: String,
    capture: Usage,
    listing: Usage,
    resolution: Usage,
}

fn main() {
    let path = std::env::args().nth(1).expect("an input path");
    let json = std::fs::read_to_string(path).expect("a readable input");
    let input: Input = serde_json::from_str(&json).expect("a rehearsal input");
    let output = rehearse(&input);

    println!("{}", serde_json::to_string(&output).expect("a report"));
}

fn rehearse(input: &Input) -> Output {
    let env = forked(input);
    let release = &input.release;
    let provider = address(&env, &release.provider);
    let deployer = address(&env, &release.deployer);
    let factory = predicted(&env, &deployer, &release.factory_salt);
    let resolver = predicted(&env, &deployer, &release.resolver_salt);
    let seed: i128 = release.seed.parse().expect("a seed");

    add_house(&env, input, seed);

    let market_wasm = code("market");
    let resolver_wasm = code("resolver");
    let market_hash = env.deployer().upload_contract_wasm(market_wasm.as_slice());
    let resolver_hash = env
        .deployer()
        .upload_contract_wasm(resolver_wasm.as_slice());

    env.register_at(
        &factory,
        code("factory").as_slice(),
        (
            provider.clone(),
            resolver.clone(),
            resolver_hash,
            market_hash,
            release.fee_bps,
        ),
    );
    env.register_at(
        &resolver,
        resolver_wasm.as_slice(),
        (factory.clone(), provider, ROUND_LENGTH as u32),
    );
    env.mock_all_auths();

    let prices = ResolverClient::new(&env, &resolver);
    let listings = MarketFactoryClient::new(&env, &factory);
    let pins = pins(&prices);
    let open = input.close - ROUND_LENGTH;

    env.ledger().set_timestamp(open + AFTER_BOUNDARY);

    let opening = prices.fix(&open);
    let capture = usage(&env, &input.rates);
    let market = listings.list_round(&open, &seed);
    let listing = usage(&env, &input.rates);

    env.ledger().set_timestamp(input.close + AFTER_BOUNDARY);

    let result = prices.resolve(&market);
    let resolution = usage(&env, &input.rates);
    let closing = prices.fixing(&input.close);

    Output {
        factory: text(&factory),
        resolver: text(&resolver),
        pins,
        opening_checks: checks(&opening),
        closing_checks: checks(&closing),
        resolution_result: format!("{result:?}"),
        capture,
        listing,
        resolution,
    }
}

fn forked(input: &Input) -> Env {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let ledger = &input.ledger;

    env.ledger().set(LedgerInfo {
        protocol_version: ledger.protocol_version,
        sequence_number: ledger.sequence,
        timestamp: ledger.timestamp,
        network_id: Sha256::digest(ledger.passphrase.as_bytes()).into(),
        base_reserve: ledger.base_reserve,
        min_temp_entry_ttl: ledger.min_temporary_ttl,
        min_persistent_entry_ttl: ledger.min_persistent_ttl,
        max_entry_ttl: ledger.max_entry_ttl,
    });
    env.cost_estimate().disable_resource_limits();

    for entry in &input.entries {
        let key = xdr::LedgerKey::from_xdr_base64(&entry.key, Limits::none()).expect("a key");
        let data =
            xdr::LedgerEntryData::from_xdr_base64(&entry.value, Limits::none()).expect("an entry");

        add_entry(&env, ledger.sequence, key, data, entry.live_until);
    }

    env
}

fn add_entry(
    env: &Env,
    sequence: u32,
    key: xdr::LedgerKey,
    data: xdr::LedgerEntryData,
    live_until: Option<u32>,
) {
    let entry = xdr::LedgerEntry {
        last_modified_ledger_seq: sequence,
        data,
        ext: xdr::LedgerEntryExt::V0,
    };

    env.host()
        .add_ledger_entry(&Rc::new(key), &Rc::new(entry), live_until)
        .expect("an added entry");
}

fn add_house(env: &Env, input: &Input, seed: i128) {
    let provider = account_id(env, &input.release.provider);
    let asset = xdr::TrustLineAsset::CreditAlphanum4(xdr::AlphaNum4 {
        asset_code: xdr::AssetCode4(*b"USDC"),
        issuer: account_id(env, &input.release.usdc_issuer),
    });
    let account = xdr::AccountEntry {
        account_id: provider.clone(),
        balance: 100_000_000_000,
        seq_num: xdr::SequenceNumber(0),
        num_sub_entries: 1,
        inflation_dest: None,
        flags: 0,
        home_domain: xdr::String32::default(),
        thresholds: xdr::Thresholds([1, 0, 0, 0]),
        signers: xdr::VecM::default(),
        ext: xdr::AccountEntryExt::V0,
    };
    let trustline = xdr::TrustLineEntry {
        account_id: provider.clone(),
        asset: asset.clone(),
        balance: i64::try_from(seed).expect("a classic balance"),
        limit: i64::MAX,
        flags: xdr::TrustLineFlags::AuthorizedFlag as u32,
        ext: xdr::TrustLineEntryExt::V0,
    };
    let sequence = input.ledger.sequence;

    add_entry(
        env,
        sequence,
        xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
            account_id: provider.clone(),
        }),
        xdr::LedgerEntryData::Account(account),
        None,
    );
    add_entry(
        env,
        sequence,
        xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine {
            account_id: provider,
            asset,
        }),
        xdr::LedgerEntryData::Trustline(trustline),
        None,
    );
}

fn address(env: &Env, strkey: &str) -> Address {
    Address::from_str(env, strkey)
}

fn account_id(env: &Env, strkey: &str) -> xdr::AccountId {
    let xdr::ScAddress::Account(account) = xdr::ScAddress::from(&address(env, strkey)) else {
        panic!("{strkey} is not a classic account");
    };

    account
}

fn predicted(env: &Env, deployer: &Address, salt: &str) -> Address {
    let mut bytes = [0; 32];

    for (index, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&salt[index * 2..index * 2 + 2], 16).expect("a hex salt");
    }

    env.deployer()
        .with_address(deployer.clone(), BytesN::from_array(env, &bytes))
        .deployed_address()
}

fn code(contract: &str) -> Vec<u8> {
    std::fs::read(format!("{CODE_DIRECTORY}/{contract}.wasm")).expect("a locked build")
}

fn text(address: &Address) -> String {
    let strkey = address.to_string();
    let mut bytes = vec![0; strkey.len() as usize];

    strkey.copy_into_slice(&mut bytes);

    String::from_utf8(bytes).expect("a strkey")
}

fn pins(resolver: &ResolverClient<'_>) -> ResolverPins {
    let config = resolver.config();
    let feed = config
        .chainlink_feed
        .to_array()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();

    ResolverPins {
        reflector: text(&config.reflector),
        redstone: text(&config.redstone),
        chainlink: text(&config.chainlink),
        chainlink_feed: feed,
        reflector_decimals: config.reflector_decimals,
        redstone_decimals: config.redstone_decimals,
        chainlink_decimals: config.chainlink_decimals,
    }
}

fn checks(fixing: &Fixing) -> [String; 2] {
    let redstone = match &fixing.redstone {
        RedStoneCheck::Read(verdict, _) => format!("{verdict:?}"),
        RedStoneCheck::Unavailable(code) => format!("Unavailable({code})"),
    };
    let chainlink = match &fixing.chainlink {
        ChainlinkCheck::Read(verdict, _) => format!("{verdict:?}"),
        ChainlinkCheck::Unavailable(code) => format!("Unavailable({code})"),
    };

    [redstone, chainlink]
}

fn usage(env: &Env, rates: &Rates) -> Usage {
    let resources = env.cost_estimate().resources();
    let per_rent_1kb = compute_rent_write_fee_per_1kb(
        rates.state_bytes,
        &RentWriteFeeConfiguration {
            state_target_size_bytes: rates.state_target_bytes,
            rent_fee_1kb_state_size_low: rates.rent_1kb_at_empty,
            rent_fee_1kb_state_size_high: rates.rent_1kb_at_target,
            state_size_rent_fee_growth_factor: rates.rent_growth_factor,
        },
    );
    let fee = resources.estimate_fees(
        &fee_configuration(rates),
        per_rent_1kb,
        rates.persistent_rent_denominator,
        rates.temporary_rent_denominator,
    );

    Usage {
        instructions: resources.instructions,
        memory_bytes: resources.mem_bytes,
        disk_read_entries: resources.disk_read_entries,
        footprint_entries: resources.disk_read_entries
            + resources.memory_read_entries
            + resources.write_entries,
        write_entries: resources.write_entries,
        disk_read_bytes: resources.disk_read_bytes,
        write_bytes: resources.write_bytes,
        event_bytes: resources.contract_events_size_bytes,
        fee_stroops: fee.total,
    }
}

fn fee_configuration(rates: &Rates) -> FeeConfiguration {
    FeeConfiguration {
        fee_per_instruction_increment: rates.per_instruction_increment,
        fee_per_disk_read_entry: rates.per_disk_read_entry,
        fee_per_write_entry: rates.per_write_entry,
        fee_per_disk_read_1kb: rates.per_disk_read_1kb,
        fee_per_write_1kb: rates.per_write_1kb,
        fee_per_historical_1kb: rates.per_historical_1kb,
        fee_per_contract_event_1kb: rates.per_event_1kb,
        fee_per_transaction_size_1kb: rates.per_transaction_size_1kb,
    }
}
