use soroban_sdk::{contractevent, Address, Env};

use crate::listing::Listing;

#[contractevent]
pub struct Listed {
    #[topic]
    pub market: Address,
    #[topic]
    pub start: u64,
    pub listing: Listing,
}

pub(crate) fn listed(env: &Env, market: Address, listing: Listing) {
    Listed {
        market,
        start: listing.start,
        listing,
    }
    .publish(env);
}
