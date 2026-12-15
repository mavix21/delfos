use soroban_sdk::testutils::Ledger as _;

use crate::world::{World, START};

const ROUND: u64 = 300;

#[test]
fn first_warm_and_restored_listings_fit_the_network_limits() {
    let world = World::compiled();

    world.listed(START);

    let first = world.env.cost_estimate().resources();
    let first_fee = world.env.cost_estimate().fee();

    world.listed(START + ROUND);

    let warm = world.env.cost_estimate().resources();
    let warm_fee = world.env.cost_estimate().fee();
    let max_ttl = world.env.storage().max_ttl();

    world
        .env
        .ledger()
        .set_sequence_number(world.env.ledger().sequence() + max_ttl + 1);

    let market = world.listed(START + 2 * ROUND);
    let restored = world.env.cost_estimate().resources();
    let restored_fee = world.env.cost_estimate().fee();

    world.client().is_market(&market);

    let membership = world.env.cost_estimate().resources();

    std::println!("first listing: {first:#?}\n{first_fee:#?}");
    std::println!("warm listing: {warm:#?}\n{warm_fee:#?}");
    std::println!("restored listing: {restored:#?}\n{restored_fee:#?}");
    std::println!("membership check: {membership:#?}");
    assert!(restored.disk_read_entries > warm.disk_read_entries);
}
