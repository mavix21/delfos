use soroban_sdk::{Address, IntoVal};

use crate::fixture::{register_market, FEE_BPS};
use crate::world::{decoded, Failure, World};

#[derive(Clone, Copy, Debug)]
enum Forgery {
    Amount,
    Owner,
    Instance,
    MissingTransfer,
    TransferOnly,
}

#[test]
fn split_needs_a_signature_for_exactly_this_deposit() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let bob = world.funded(2, 100);
    let other = register_market(&world.env, None, &world.provider.address, FEE_BPS);
    let before = world.client().state();

    for forgery in [
        Forgery::Amount,
        Forgery::Owner,
        Forgery::Instance,
        Forgery::MissingTransfer,
        Forgery::TransferOnly,
    ] {
        let entry = match forgery {
            Forgery::Owner => {
                let authorized = world.split_call(&alice.address, 10);
                let mut entry = world.entry(&bob, authorized);

                retarget(&mut entry, &alice.address);

                entry
            }
            _ => world.entry(&alice, forged(&world, &other, &alice.address, forgery)),
        };

        world.env.set_auths(&[entry]);

        assert_eq!(
            decoded(world.client().try_split(&alice.address, &10)),
            Err(Failure::Host),
            "{forgery:?}"
        );
        assert_eq!(world.client().state(), before, "{forgery:?}");
        assert_eq!(world.balance(&alice.address), 100, "{forgery:?}");
    }
}

fn forged(
    world: &World,
    other_market: &Address,
    owner: &Address,
    forgery: Forgery,
) -> soroban_sdk::xdr::SorobanAuthorizedInvocation {
    let args = (owner.clone(), 10_i128).into_val(&world.env);
    let transfer = world.transfer_call(owner, &world.market, 10);

    match forgery {
        Forgery::Amount => world.split_call(owner, 9),
        Forgery::Owner => world.split_call(owner, 10),
        Forgery::Instance => world.call(other_market, "split", args, std::vec![transfer]),
        Forgery::MissingTransfer => world.call(&world.market, "split", args, std::vec![]),
        Forgery::TransferOnly => transfer,
    }
}

fn retarget(entry: &mut soroban_sdk::xdr::SorobanAuthorizationEntry, address: &Address) {
    if let soroban_sdk::xdr::SorobanCredentials::Address(credentials) = &mut entry.credentials {
        credentials.address = address.into();
    }
}

#[test]
fn a_consumed_signature_cannot_split_twice() {
    let world = World::new();
    let alice = world.funded(1, 100);
    let entry = world.entry(&alice, world.split_call(&alice.address, 10));

    world.env.set_auths(std::slice::from_ref(&entry));

    assert_eq!(
        decoded(world.client().try_split(&alice.address, &10)),
        Ok(())
    );

    world.env.set_auths(&[entry]);

    assert_eq!(
        decoded(world.client().try_split(&alice.address, &10)),
        Err(Failure::Host)
    );
    assert_eq!(world.client().state().backing, 110);
}
