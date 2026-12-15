use ed25519_dalek::SigningKey;
use soroban_sdk::xdr;
use soroban_sdk::{Address, Env, TryFromVal};

use crate::signing::{account_entry, LedgerEntry, Scheme, Signer};

impl Signer {
    pub fn classic(env: &Env, seed: u8) -> Self {
        let key = SigningKey::from_bytes(&[seed; 32]);
        let account = xdr::ScAddress::Account(account_id(&key));

        Self {
            address: Address::try_from_val(env, &account).unwrap(),
            key,
            scheme: Scheme::Classic,
        }
    }

    pub fn account_entry(&self) -> LedgerEntry {
        let master_weight = 1;

        account_entry(
            account_id(&self.key),
            [master_weight, 1, 1, 1],
            std::vec![],
            0,
        )
    }
}

fn account_id(key: &SigningKey) -> xdr::AccountId {
    xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256(
        key.verifying_key().to_bytes(),
    )))
}
