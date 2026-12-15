use market::Outcome;
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::IntoVal;

use crate::world::{World, START};

fn cost(world: &World, operation: &str) -> i64 {
    let estimate = world.env.cost_estimate();
    let fee = estimate.fee().total;
    println!("{operation}: {fee} stroops {:?}", estimate.resources());
    fee
}

const ROUND: u64 = 300;
const LISTING_BUDGET: i64 = 2_000_000;

#[test]
fn compiled_round_stays_within_its_resource_budgets() {
    let world = World::compiled();

    world.listed(START);
    assert!(cost(&world, "first") <= LISTING_BUDGET);

    let market = world.listed(START + ROUND);

    assert!(cost(&world, "warm") <= LISTING_BUDGET);

    let owner = &world.provider.address;
    let amount = 10_000_000_i128;
    let end = START + 2 * ROUND;
    world.mint(owner, amount);
    world.sign(
        &world.provider,
        world.call(
            &market,
            "buy",
            (owner.clone(), Outcome::Yes, amount, 1_i128, end).into_val(&world.env),
            vec![world.transfer_call(owner, &market, amount)],
        ),
    );
    let client = world.market(&market);
    client.buy(owner, &Outcome::Yes, &amount, &1, &end);
    assert!(cost(&world, "buy") <= 200_000);

    world.sign(
        &world.provider,
        world.call(
            &market,
            "sell",
            (owner.clone(), Outcome::Yes, amount, 1_i128, end).into_val(&world.env),
            vec![],
        ),
    );
    client.sell(owner, &Outcome::Yes, &amount, &1, &end);
    assert!(cost(&world, "sell") <= 40_000);

    world.at(end + 5);
    world.fixing(end, 10_100);
    assert!(cost(&world, "fix") <= 300_000);

    world.resolver().resolve(&market);
    assert!(cost(&world, "resolve") <= 20_000);

    client.redeem_for(owner);
    assert!(cost(&world, "redeem") <= 30_000);

    client.redeem_pool();
    assert!(cost(&world, "pool") <= 25_000);

    let uncaptured = world.listed(end);
    world.at(end + ROUND + 5);
    world.quote(end + ROUND, 10_100, 10_100);
    world.env.set_auths(&[]);
    world.resolver().resolve(&uncaptured);
    assert!(cost(&world, "resolve_and_fix") <= 300_000);

    let max_ttl = world.env.storage().max_ttl();

    world
        .env
        .ledger()
        .set_sequence_number(world.env.ledger().sequence() + max_ttl + 1);

    let restored = world.listed(START + 3 * ROUND);
    assert!(cost(&world, "restored") <= 1_300_000_000);

    assert!(world.client().is_market(&restored));
}
