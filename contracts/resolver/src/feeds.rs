pub mod chainlink;
pub mod redstone;
pub mod reflector;

use soroban_sdk::xdr::ScErrorType;
use soroban_sdk::{Error, InvokeError};

use crate::error::ResolverError;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Reading<T> {
    Record(T),
    Unavailable(u32),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Normalized {
    Unusable,
    AboveRange,
    At(u128),
}

type Reply<T, E> = Result<Result<T, E>, Result<Error, InvokeError>>;

fn check_reply<T, E>(reply: Reply<T, E>) -> Result<Reading<T>, ResolverError> {
    match reply {
        Ok(Ok(record)) => Ok(Reading::Record(record)),
        Err(Ok(error)) if error.is_type(ScErrorType::Contract) => {
            Ok(Reading::Unavailable(error.get_code()))
        }
        _ => Err(ResolverError::CheckReadFailed),
    }
}

fn primary_reply<T, E>(reply: Reply<T, E>) -> Result<T, ResolverError> {
    match reply {
        Ok(Ok(value)) => Ok(value),
        _ => Err(ResolverError::PrimaryUnavailable),
    }
}
