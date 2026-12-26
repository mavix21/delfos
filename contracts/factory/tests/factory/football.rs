use crate::{
    fixture::CUTOFF,
    signing::Signer,
    world::{World, SEED},
};
use event_factory::EventFactoryClient;
use event_resolver::{Error, EventResolverClient, Reason, Resolution};
use event_terms::{Fixture, BOND};
use market::{Finality, Outcome};
use soroban_sdk::{xdr::ToXdr, Address, IntoVal, String};

const FINISH: u64 = CUTOFF + 7200;
const DEADLINE: u64 = CUTOFF + 86400;

fn listed(world: &World) -> Address {
    let env = &world.env;
    let factory = EventFactoryClient::new(env, &world.factory);
    let fixture = Fixture {
        id: 321,
        home: String::from_str(env, "Everton"),
        away: String::from_str(env, "Sunderland"),
        kickoff: CUTOFF,
    };
    let market = env
        .deployer()
        .with_address(
            world.factory.clone(),
            env.crypto().sha256(&321u32.to_xdr(env)).to_bytes(),
        )
        .deployed_address();
    let provider = &world.provider.address;
    let transfer = world.transfer_call(provider, &market, SEED);
    let seed = world.call(&market, "seed", (SEED,).into_val(env), vec![transfer]);
    let listing = world.call(
        &world.factory,
        "list_match",
        (fixture.clone(), SEED).into_val(env),
        vec![seed],
    );
    world.mint(provider, SEED);
    world.sign(&world.provider, listing);
    factory.list_match(&fixture, &SEED)
}

fn resolver(world: &World) -> EventResolverClient<'_> {
    EventResolverClient::new(&world.env, &world.resolver)
}

fn authorize_finish(world: &World, market: &Address) {
    let call = world.call(
        &world.resolver,
        "finish",
        (market.clone(),).into_val(&world.env),
        vec![],
    );
    world.sign(&world.provider, call);
}

fn finish(world: &World, market: &Address) {
    world.at(FINISH);
    authorize_finish(world, market);
    resolver(world).finish(market);
}

fn propose(world: &World, market: &Address) -> Signer {
    let author = Signer::contract(&world.env, 43);
    world.mint(&author.address, BOND);
    let transfer = world.transfer_call(&author.address, &world.resolver, BOND);
    world.sign(
        &author,
        world.call(
            &world.resolver,
            "propose",
            (market.clone(), author.address.clone(), Resolution::Yes).into_val(&world.env),
            vec![transfer],
        ),
    );
    resolver(world).propose(market, &author.address, &Resolution::Yes);
    author
}

fn challenge(world: &World, market: &Address) -> Signer {
    let challenger = Signer::contract(&world.env, 44);
    world.mint(&challenger.address, BOND);
    let transfer = world.transfer_call(&challenger.address, &world.resolver, BOND);
    world.sign(
        &challenger,
        world.call(
            &world.resolver,
            "dispute",
            (market.clone(), challenger.address.clone()).into_val(&world.env),
            vec![transfer],
        ),
    );
    resolver(world).dispute(market, &challenger.address);
    challenger
}

#[test]
fn signed_listing_and_trade_pay_from_the_market_only_after_the_full_window() {
    let (world, arbiter) = World::football();
    let id = listed(&world);
    let factory = EventFactoryClient::new(&world.env, &world.factory);
    let market = world.market(&id);
    let resolver = resolver(&world);
    let receipt = resolver.receipt(&id);
    assert!(factory.is_market(&id));
    assert_eq!(receipt.rules.hash(&world.env), market.config().rules_hash);
    assert_eq!(receipt.rules.arbiter, arbiter.address);
    let owner = Signer::contract(&world.env, 32);
    let amount = 10_000_000i128;
    world.mint(&owner.address, amount);
    let quote = market.quote_buy(&Outcome::Yes, &amount);
    let min = i128::try_from(quote.shares_out).unwrap();
    let transfer = world.transfer_call(&owner.address, &id, amount);
    world.sign(
        &owner,
        world.call(
            &id,
            "buy",
            (
                owner.address.clone(),
                Outcome::Yes,
                amount,
                min,
                quote.expires_at,
            )
                .into_val(&world.env),
            vec![transfer],
        ),
    );
    market.buy(
        &owner.address,
        &Outcome::Yes,
        &amount,
        &min,
        &quote.expires_at,
    );
    let sold = min / 2;
    let sale = market.quote_sell(&Outcome::Yes, &sold);
    let cash = i128::try_from(sale.usdc_out).unwrap();
    world.sign(
        &owner,
        world.call(
            &id,
            "sell",
            (
                owner.address.clone(),
                Outcome::Yes,
                sold,
                cash,
                sale.expires_at,
            )
                .into_val(&world.env),
            vec![],
        ),
    );
    market.sell(
        &owner.address,
        &Outcome::Yes,
        &sold,
        &cash,
        &sale.expires_at,
    );
    assert_eq!(world.balance(&owner.address), cash);
    world.at(CUTOFF + 5399);
    authorize_finish(&world, &id);
    assert_eq!(resolver.try_finish(&id), Err(Ok(Error::TooEarly)));
    world.env.set_auths(&[]);
    world.at(FINISH);
    assert!(matches!(resolver.try_finish(&id), Err(Err(_))));
    assert_eq!(
        resolver.try_propose(&id, &owner.address, &Resolution::Yes),
        Err(Ok(Error::TooEarly))
    );
    finish(&world, &id);
    let author = propose(&world, &id);
    assert_eq!(world.balance(&world.resolver), BOND);
    assert_eq!(world.balance(&id), SEED + amount - cash);
    world.at(FINISH + 3599);
    assert_eq!(resolver.try_resolve(&id), Err(Ok(Error::TooEarly)));
    assert_eq!(
        resolver.try_arbitrate(&id, &Resolution::No),
        Err(Ok(Error::WrongPhase))
    );
    world.at(FINISH + 3600);
    assert_eq!(
        resolver.try_dispute(&id, &owner.address),
        Err(Ok(Error::Closed))
    );
    resolver.resolve(&id);
    assert_eq!(
        market.state().finality,
        Finality::Final(market::Resolution::Yes)
    );
    assert_eq!(market.redeem_for(&owner.address), min - sold);
    assert_eq!(resolver.claim(&id, &author.address), BOND);
    assert_eq!(
        resolver.try_claim(&id, &author.address),
        Err(Ok(Error::NoBond))
    );
    assert_eq!(resolver.try_resolve(&id), Err(Ok(Error::AlreadyFinal)));
}

#[test]
fn only_the_named_arbiter_can_overturn_a_disputed_proposal() {
    let (world, arbiter) = World::football();
    let id = listed(&world);
    let resolver = resolver(&world);
    finish(&world, &id);
    let proposer = propose(&world, &id);
    assert_eq!(
        resolver.try_dispute(&id, &proposer.address),
        Err(Ok(Error::WrongPhase))
    );
    let challenger = challenge(&world, &id);
    world.at(FINISH + 3600);
    assert_eq!(resolver.try_resolve(&id), Err(Ok(Error::WrongPhase)));
    assert!(matches!(
        resolver.try_arbitrate(&id, &Resolution::No),
        Err(Err(_))
    ));
    world.sign(
        &arbiter,
        world.call(
            &world.resolver,
            "arbitrate",
            (id.clone(), Resolution::No).into_val(&world.env),
            vec![],
        ),
    );
    resolver.arbitrate(&id, &Resolution::No);
    assert_eq!(
        world.market(&id).state().finality,
        Finality::Final(market::Resolution::No)
    );
    assert!(
        matches!(resolver.receipt(&id).finality,event_resolver::Finality::Final(decision) if decision.reason==Reason::Arbitrated)
    );
    assert_eq!(
        resolver.try_claim(&id, &proposer.address),
        Err(Ok(Error::NoBond))
    );
    assert_eq!(resolver.claim(&id, &challenger.address), 2 * BOND);
    assert_eq!(world.balance(&challenger.address), 2 * BOND);
}

#[test]
fn missing_whistle_cannot_lock_the_pool() {
    let (world, _) = World::football();
    let id = listed(&world);
    world.at(DEADLINE);
    resolver(&world).resolve(&id);
    assert_eq!(world.market(&id).redeem_pool(), SEED);
    assert_eq!(
        world.market(&id).state().finality,
        Finality::Final(market::Resolution::Void)
    );
}

#[test]
fn the_deadline_ends_arbitration_and_returns_both_bonds() {
    let (world, _) = World::football();
    let id = listed(&world);
    let resolver = resolver(&world);
    finish(&world, &id);
    let proposer = propose(&world, &id);
    let challenger = challenge(&world, &id);
    world.at(DEADLINE);
    assert_eq!(
        resolver.try_arbitrate(&id, &Resolution::Yes),
        Err(Ok(Error::Closed))
    );
    resolver.resolve(&id);
    assert_eq!(
        world.market(&id).state().finality,
        Finality::Final(market::Resolution::Void)
    );
    assert_eq!(resolver.claim(&id, &proposer.address), BOND);
    assert_eq!(resolver.claim(&id, &challenger.address), BOND);
}
