use soroban_sdk::testutils::Ledger as _;

use crate::world::{World, START};

const ROUND: u64 = 300;
const HOUSE_FEE_CAP: i64 = 100_000_000;

#[test]
fn first_warm_and_restored_listings_fit_the_network_limits_and_warm_ones_the_house_fee_cap() {
    let world = World::compiled();

    world.listed(START);
    world.listed(START + ROUND);

    let warm = world.env.cost_estimate().fee().total;
    let max_ttl = world.env.storage().max_ttl();

    world
        .env
        .ledger()
        .set_sequence_number(world.env.ledger().sequence() + max_ttl + 1);

    let restored = world.listed(START + 2 * ROUND);

    assert!(warm <= HOUSE_FEE_CAP);
    assert!(world.client().is_market(&restored));
}
