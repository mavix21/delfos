use crate::world::{World, START};

const FACTORY: &str = "CBU3SSEHZVGZDQDQDMVI3JFBSGAOHPUY3SQTW6ROLDPC2LYSRV562VZF";
const RESOLVER: &str = "CCB5NJ32SJYUFHHEZUMJSJECPLWJ3LPIVSDKYGC67BOGY3TY2LCELHL6";
const PROVIDER: &str = "GAV4FAALGMLOACJAT76XK7NLDHGPBLUEXR5OSBSU4HUBOEWSOD3FH6AH";
const MARKET: &str = "CADKQHB53UAQMOMGKEW23JJOSYFIMJIGMQRLWWSWBS3GZ46REB4J6DIG";
pub const RULES_HASH: [u8; 32] = [
    0xad, 0x16, 0xd2, 0x69, 0x26, 0xf7, 0x37, 0xff, 0xb2, 0x65, 0xac, 0x0c, 0xd5, 0x73, 0x0c, 0x8c,
    0x2d, 0x77, 0xb9, 0x65, 0x18, 0x14, 0x56, 0x16, 0xbb, 0x9a, 0x87, 0x3b, 0x9c, 0x3e, 0xa7, 0x58,
];

#[test]
fn a_listing_matches_the_identity_vector_the_house_derives() {
    let world = World::new();
    let market = world.listed(START);

    assert_eq!(
        [
            world.factory.to_string(),
            world.resolver.to_string(),
            world.provider.address.to_string(),
            market.to_string(),
        ]
        .map(|address| address.to_string()),
        [FACTORY, RESOLVER, PROVIDER, MARKET].map(std::string::String::from)
    );
    assert_eq!(
        world.client().listing(&market).rules_hash.to_array(),
        RULES_HASH
    );
}
