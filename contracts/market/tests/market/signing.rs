use ed25519_dalek::{Signer as _, SigningKey};
use sha2::{Digest, Sha256};
use soroban_sdk::auth::{Context, CustomAccountInterface};
use soroban_sdk::crypto::Hash;
use soroban_sdk::xdr::{self, Limits, WriteXdr};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, TryFromVal, Val, Vec,
};

use crate::fixture::{issuer_id, TESTNET_NETWORK_ID, USDC_ISSUER};

const ISSUER_SEED: [u8; 32] = [9; 32];

#[contracttype]
enum AccountKey {
    PublicKey,
}

#[contracterror]
#[repr(u32)]
pub enum AccountError {
    Unconfigured = 1,
}

#[contract]
pub struct TestAccount;

#[contractimpl]
impl TestAccount {
    pub fn __constructor(env: Env, public_key: BytesN<32>) {
        env.storage()
            .instance()
            .set(&AccountKey::PublicKey, &public_key);
    }
}

#[contractimpl]
impl CustomAccountInterface for TestAccount {
    type Signature = BytesN<64>;
    type Error = AccountError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: BytesN<64>,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), AccountError> {
        let public_key: BytesN<32> = env
            .storage()
            .instance()
            .get(&AccountKey::PublicKey)
            .ok_or(AccountError::Unconfigured)?;

        env.crypto()
            .ed25519_verify(&public_key, &signature_payload.into(), &signature);

        Ok(())
    }
}

#[derive(Clone, Copy)]
pub(crate) enum Scheme {
    Contract,
    Classic,
}

#[derive(Clone)]
pub struct Signer {
    pub address: Address,
    pub(crate) key: SigningKey,
    pub(crate) scheme: Scheme,
}

impl Signer {
    pub fn contract(env: &Env, seed: u8) -> Self {
        let key = SigningKey::from_bytes(&[seed; 32]);
        let public_key = BytesN::from_array(env, &key.verifying_key().to_bytes());

        Self {
            address: env.register(TestAccount, (public_key,)),
            key,
            scheme: Scheme::Contract,
        }
    }

    pub fn issuer(env: &Env) -> Self {
        Self {
            address: Address::from_str(env, USDC_ISSUER),
            key: SigningKey::from_bytes(&ISSUER_SEED),
            scheme: Scheme::Classic,
        }
    }

    fn signature(&self, payload: &[u8; 32]) -> xdr::ScVal {
        let signature = bytes(&self.key.sign(payload).to_bytes());

        match self.scheme {
            Scheme::Contract => signature,
            Scheme::Classic => {
                let public_key = bytes(&self.key.verifying_key().to_bytes());
                let entry = xdr::ScMap::sorted_from([
                    (symbol("public_key"), public_key),
                    (symbol("signature"), signature),
                ])
                .unwrap();

                xdr::ScVal::Vec(Some(
                    std::vec![xdr::ScVal::Map(Some(entry))].try_into().unwrap(),
                ))
            }
        }
    }

    pub fn sign(
        &self,
        nonce: i64,
        expiration_ledger: u32,
        invocation: xdr::SorobanAuthorizedInvocation,
    ) -> xdr::SorobanAuthorizationEntry {
        let preimage =
            xdr::HashIdPreimage::SorobanAuthorization(xdr::HashIdPreimageSorobanAuthorization {
                network_id: xdr::Hash(TESTNET_NETWORK_ID),
                nonce,
                signature_expiration_ledger: expiration_ledger,
                invocation: invocation.clone(),
            });
        let payload = Sha256::digest(preimage.to_xdr(Limits::none()).unwrap()).into();

        xdr::SorobanAuthorizationEntry {
            credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
                address: (&self.address).into(),
                nonce,
                signature_expiration_ledger: expiration_ledger,
                signature: self.signature(&payload),
            }),
            root_invocation: invocation,
        }
    }
}

fn bytes(value: &[u8]) -> xdr::ScVal {
    xdr::ScVal::Bytes(xdr::ScBytes(value.to_vec().try_into().unwrap()))
}

fn symbol(value: &str) -> xdr::ScVal {
    xdr::ScVal::Symbol(value.try_into().unwrap())
}

pub fn invocation(
    env: &Env,
    contract: &Address,
    function: &str,
    args: Vec<Val>,
    calls: std::vec::Vec<xdr::SorobanAuthorizedInvocation>,
) -> xdr::SorobanAuthorizedInvocation {
    let args: std::vec::Vec<xdr::ScVal> = args
        .iter()
        .map(|arg| xdr::ScVal::try_from_val(env, &arg).unwrap())
        .collect();

    xdr::SorobanAuthorizedInvocation {
        function: xdr::SorobanAuthorizedFunction::ContractFn(xdr::InvokeContractArgs {
            contract_address: contract.into(),
            function_name: function.try_into().unwrap(),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: calls.try_into().unwrap(),
    }
}

pub type LedgerEntry = (
    std::boxed::Box<xdr::LedgerKey>,
    (std::boxed::Box<xdr::LedgerEntry>, Option<u32>),
);

pub fn issuer_entry() -> LedgerEntry {
    let key = SigningKey::from_bytes(&ISSUER_SEED);
    let signer = xdr::Signer {
        key: xdr::SignerKey::Ed25519(xdr::Uint256(key.verifying_key().to_bytes())),
        weight: 1,
    };
    let revocable_and_clawback = 0b1010;

    account_entry(
        issuer_id(),
        [0, 1, 1, 1],
        std::vec![signer],
        revocable_and_clawback,
    )
}

pub fn account_entry(
    account_id: xdr::AccountId,
    thresholds: [u8; 4],
    signers: std::vec::Vec<xdr::Signer>,
    flags: u32,
) -> LedgerEntry {
    let entry = xdr::LedgerEntry {
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
        data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id: account_id.clone(),
            balance: 0,
            flags,
            home_domain: Default::default(),
            inflation_dest: None,
            num_sub_entries: signers.len() as u32,
            seq_num: xdr::SequenceNumber(0),
            thresholds: xdr::Thresholds(thresholds),
            signers: signers.try_into().unwrap(),
            ext: xdr::AccountEntryExt::V0,
        }),
    };
    let ledger_key = xdr::LedgerKey::Account(xdr::LedgerKeyAccount { account_id });

    (ledger_key.into(), (entry.into(), None))
}
