use resolver::feeds::chainlink::ChainlinkRound;
use resolver::feeds::redstone::RedStonePrice;
use resolver::feeds::reflector::ReflectorPrice;
use resolver::{ChainlinkCheck, Fixing, RedStoneCheck, Verdict};
use soroban_sdk::testutils::Events as _;
use soroban_sdk::{symbol_short, xdr, Map, Symbol, TryFromVal, Val, I256, U256};

use crate::doubles::{PriceData, Round};
use crate::world::{World, START};

const AT: u64 = START;

fn announced(world: &World) -> Fixing {
    let events = world.env.events().all().filter_by_contract(&world.resolver);
    let [event] = events.events() else {
        panic!("one receipt");
    };
    let xdr::ContractEventBody::V0(body) = &event.body;
    let data = Val::try_from_val(&world.env, &body.data).expect("event data");
    let fields = Map::<Symbol, Val>::try_from_val(&world.env, &data).expect("named fields");
    let fixing = fields.get(symbol_short!("fixing")).expect("a fixing");

    Fixing::try_from_val(&world.env, &fixing).expect("a typed fixing")
}

#[test]
fn a_disputed_fixing_is_reconstructed_from_its_receipt() {
    let world = World::new();
    let oversize_price = U256::from_u32(&world.env, 1).shl(200);
    let oversize_answer = I256::from_i32(&world.env, 1).shl(200);

    world.at(AT + 5);
    world.primary(AT, 10_000);
    world.feeds.redstone(&PriceData {
        price: oversize_price.clone(),
        package_timestamp: AT * 1_000,
        write_timestamp: AT * 1_000 + 1,
    });
    world.feeds.chainlink(&Round {
        answer: oversize_answer.clone(),
        round_id: 7,
        timestamp: AT,
    });
    world.fix(AT);

    let receipt = announced(&world);

    assert_eq!(world.client().fixing(&AT), receipt);
    assert_eq!(
        receipt,
        Fixing {
            t: AT,
            captured_at: AT + 5,
            ledger: world.env.ledger().sequence(),
            primary: ReflectorPrice {
                price: 10_000_000_000_000_000,
                timestamp: AT,
            },
            redstone: RedStoneCheck::Read(
                Verdict::Divergent,
                RedStonePrice {
                    price: oversize_price,
                    package_timestamp: AT * 1_000,
                    write_timestamp: AT * 1_000 + 1,
                    decimals: 8,
                },
            ),
            chainlink: ChainlinkCheck::Read(
                Verdict::Divergent,
                ChainlinkRound {
                    answer: oversize_answer,
                    round_id: 7,
                    timestamp: AT,
                },
            ),
        }
    );
}
