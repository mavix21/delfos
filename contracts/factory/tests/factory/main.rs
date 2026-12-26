#[path = "../../../market/tests/market/fixture.rs"]
mod fixture;
#[path = "../../../market/tests/market/signing.rs"]
mod signing;
#[path = "../../../resolver/tests/resolver"]
mod resolver_tests {
    pub mod doubles;
}

mod house;
mod world;

mod archival;
mod config;
mod football;
mod identity;
mod listing;
mod resources;
mod rollback;
