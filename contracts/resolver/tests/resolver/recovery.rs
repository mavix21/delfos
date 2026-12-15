use resolver::market::Resolution;
use resolver::{Reason, ResolverError};
use soroban_sdk::testutils::Ledger as _;

use crate::doubles::Behavior;
use crate::world::{refused, renewed_records, World, END, SEED, START};

fn max_ttl(world: &World) -> u32 {
    world
        .env
        .as_contract(&world.resolver, || world.env.storage().max_ttl())
}

fn advance(world: &World, ledgers: u32) {
    world.env.ledger().with_mut(|ledger| {
        ledger.sequence_number += ledgers;
    });
}

fn silence_feeds(world: &World) {
    world.feeds.reflector_behaves("base", Behavior::Panic);
    world
        .feeds
        .redstone_behaves("read_price_data", Behavior::Panic);
    world.feeds.chainlink_behaves(Behavior::Panic);
}

#[test]
fn an_archived_close_is_restored_delivered_once_and_keeps_its_evidence() {
    let world = World::new();

    world.open(START, 10_000);
    advance(&world, max_ttl(&world) / 2 + 1);
    world.mint(&world.provider.address, SEED);

    let market = world
        .list(1, &world.listing(START))
        .expect("a listed round");

    assert_eq!(renewed_records(&world), 2);

    world.closes_at(END, 10_100);

    let close = world.fix(END);
    let terms = world.client().round(&market);
    let opening = world.client().fixing(&START);

    silence_feeds(&world);
    advance(&world, max_ttl(&world) + 1);
    world.at(END + 86_400);

    assert_eq!(world.resolve(&market), Ok(Resolution::Yes));
    assert!(world.env.cost_estimate().resources().disk_read_entries > 0);
    assert_eq!(renewed_records(&world), 3);

    advance(&world, max_ttl(&world) + 1);

    assert_eq!(world.client().fixing(&END), close);
    assert_eq!(world.client().fixing(&START), opening);
    assert_eq!(world.client().round(&market), terms);
    assert_eq!(
        world.resolve(&market),
        Err(Some(ResolverError::AlreadyFinal))
    );
}

#[test]
fn a_missing_close_renews_what_it_touched_without_creating_a_fixing() {
    let world = World::new();
    let market = world.listed_round(1, START);

    silence_feeds(&world);
    advance(&world, max_ttl(&world) + 1);
    world.at(END + 900);

    assert_eq!(world.resolve(&market), Ok(Resolution::Void));
    world.assert_finalized(&market, Resolution::Void, Reason::MissingClose);
    assert_eq!(renewed_records(&world), 2);
    assert_eq!(
        refused(world.client().try_fixing(&END)),
        Some(ResolverError::MissingFixing)
    );
}
