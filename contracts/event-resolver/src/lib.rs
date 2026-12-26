#![no_std]

use event_terms::{Rules, BOND, USDC, WINDOW};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, symbol_short,
    token::TokenClient, Address, Env, Executable, IntoVal,
};

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    InvalidBinding = 400,
    Unbound = 401,
    TooEarly = 402,
    Closed = 403,
    WrongPhase = 404,
    AlreadyFinal = 405,
    NoBond = 406,
    InvalidParty = 407,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ResultKind {
    Yes,
    No,
    Void,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    Unchallenged,
    Arbitrated,
    Deadline,
}

#[contracttype]
#[derive(Clone)]
pub struct Proposal {
    pub proposer: Address,
    pub result: ResultKind,
    pub at: u64,
    pub until: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Dispute {
    pub challenger: Address,
    pub at: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Decision {
    pub result: ResultKind,
    pub reason: Reason,
    pub at: u64,
}

#[contracttype]
#[derive(Clone)]
pub enum Claim {
    Awaiting,
    Proposed(Proposal),
    Disputed(Proposal, Dispute),
}

#[contracttype]
#[derive(Clone)]
pub enum Finality {
    Open,
    Final(Decision),
}

#[contracttype]
#[derive(Clone)]
pub struct Receipt {
    pub rules: Rules,
    pub finished: Option<u64>,
    pub claim: Claim,
    pub finality: Finality,
}

#[contractevent]
pub struct Finalized {
    #[topic]
    pub market: Address,
    pub result: ResultKind,
    pub reason: Reason,
}

#[contractevent]
pub struct Proposed {
    #[topic]
    pub market: Address,
    pub proposal: Proposal,
}

#[contractevent]
pub struct Disputed {
    #[topic]
    pub market: Address,
    pub dispute: Dispute,
}

fn bond(env: &Env, party: &Address) -> Result<(), Error> {
    party.require_auth();
    let usdc = Address::from_str(env, USDC);
    let resolver = env.current_contract_address();
    if *party == resolver
        || *party == usdc
        || *party
            == Address::from_str(
                env,
                "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
            )
    {
        return Err(Error::InvalidParty);
    }
    TokenClient::new(env, &usdc).transfer(party, resolver, &BOND);
    Ok(())
}

fn open(env: &Env, market: &Address) -> Result<Receipt, Error> {
    let receipt = EventResolver::receipt(env.clone(), market.clone())?;
    if matches!(receipt.finality, Finality::Final(_)) {
        return Err(Error::AlreadyFinal);
    }
    Ok(receipt)
}

fn decide(
    env: &Env,
    market: Address,
    mut receipt: Receipt,
    result: ResultKind,
    reason: Reason,
) -> Result<(), Error> {
    let store = env.storage().persistent();
    if let Claim::Proposed(proposal) | Claim::Disputed(proposal, _) = &receipt.claim {
        let proposer = (market.clone(), proposal.proposer.clone());
        if let Claim::Disputed(_, dispute) = &receipt.claim {
            let challenger = (market.clone(), dispute.challenger.clone());
            if reason == Reason::Deadline {
                store.set(&proposer, &BOND);
                store.set(&challenger, &BOND);
            } else {
                let winner = if result == proposal.result {
                    proposer
                } else {
                    challenger
                };
                store.set(&winner, &(2 * BOND));
            }
        } else {
            store.set(&proposer, &BOND);
        }
    }
    receipt.finality = Finality::Final(Decision {
        result,
        reason,
        at: env.ledger().timestamp(),
    });
    store.set(&market, &receipt);
    env.invoke_contract::<()>(&market, &symbol_short!("resolve"), (result,).into_val(env));
    Finalized {
        market,
        result,
        reason,
    }
    .publish(env);
    Ok(())
}

#[contract]
pub struct EventResolver;

#[contractimpl]
impl EventResolver {
    pub fn __constructor(env: Env, factory: Address) -> Result<(), Error> {
        if !matches!(factory.executable(), Some(Executable::Wasm(_))) {
            return Err(Error::InvalidBinding);
        }
        env.storage()
            .instance()
            .set(&symbol_short!("factory"), &factory);
        Ok(())
    }

    pub fn bind(env: Env, market: Address, rules: Rules) -> Result<(), Error> {
        let factory: Address = env
            .storage()
            .instance()
            .get(&symbol_short!("factory"))
            .ok_or(Error::InvalidBinding)?;
        factory.require_auth();
        let store = env.storage().persistent();
        if rules.resolver != env.current_contract_address() || store.has(&market) {
            return Err(Error::InvalidBinding);
        }
        store.set(
            &market,
            &Receipt {
                rules,
                finished: None,
                claim: Claim::Awaiting,
                finality: Finality::Open,
            },
        );
        Ok(())
    }

    pub fn receipt(env: Env, market: Address) -> Result<Receipt, Error> {
        env.storage()
            .persistent()
            .get(&market)
            .ok_or(Error::Unbound)
    }

    pub fn finish(env: Env, market: Address) -> Result<(), Error> {
        let mut receipt = open(&env, &market)?;
        receipt.rules.provider.require_auth();
        let now = env.ledger().timestamp();
        if now < receipt.rules.fixture.kickoff + 5400 {
            return Err(Error::TooEarly);
        }
        if now >= receipt.rules.deadline - WINDOW {
            return Err(Error::Closed);
        }
        if receipt.finished.is_some() {
            return Err(Error::WrongPhase);
        }
        receipt.finished = Some(now);
        env.storage().persistent().set(&market, &receipt);
        Ok(())
    }

    pub fn propose(
        env: Env,
        market: Address,
        proposer: Address,
        result: ResultKind,
    ) -> Result<(), Error> {
        let mut receipt = open(&env, &market)?;
        let at = env.ledger().timestamp();
        if receipt.finished.is_none() {
            return Err(Error::TooEarly);
        }
        if !matches!(receipt.claim, Claim::Awaiting) {
            return Err(Error::WrongPhase);
        }
        if at >= receipt.rules.deadline - WINDOW {
            return Err(Error::Closed);
        }
        bond(&env, &proposer)?;
        let proposal = Proposal {
            proposer,
            result,
            at,
            until: at + WINDOW,
        };
        receipt.claim = Claim::Proposed(proposal.clone());
        env.storage().persistent().set(&market, &receipt);
        Proposed { market, proposal }.publish(&env);
        Ok(())
    }

    pub fn dispute(env: Env, market: Address, challenger: Address) -> Result<(), Error> {
        let mut receipt = open(&env, &market)?;
        let Claim::Proposed(proposal) = &receipt.claim else {
            return Err(Error::WrongPhase);
        };
        let at = env.ledger().timestamp();
        if at >= proposal.until {
            return Err(Error::Closed);
        }
        if challenger == proposal.proposer {
            return Err(Error::WrongPhase);
        }
        bond(&env, &challenger)?;
        let dispute = Dispute { challenger, at };
        receipt.claim = Claim::Disputed(proposal.clone(), dispute.clone());
        env.storage().persistent().set(&market, &receipt);
        Disputed { market, dispute }.publish(&env);
        Ok(())
    }

    pub fn arbitrate(env: Env, market: Address, result: ResultKind) -> Result<(), Error> {
        let receipt = open(&env, &market)?;
        if !matches!(receipt.claim, Claim::Disputed(..)) {
            return Err(Error::WrongPhase);
        }
        if env.ledger().timestamp() >= receipt.rules.deadline {
            return Err(Error::Closed);
        }
        receipt.rules.arbiter.require_auth();
        decide(&env, market, receipt, result, Reason::Arbitrated)
    }

    pub fn resolve(env: Env, market: Address) -> Result<(), Error> {
        let receipt = open(&env, &market)?;
        if env.ledger().timestamp() >= receipt.rules.deadline {
            return decide(&env, market, receipt, ResultKind::Void, Reason::Deadline);
        }
        let Claim::Proposed(proposal) = &receipt.claim else {
            return Err(Error::WrongPhase);
        };
        if env.ledger().timestamp() < proposal.until {
            return Err(Error::TooEarly);
        }
        let result = proposal.result;
        decide(&env, market, receipt, result, Reason::Unchallenged)
    }

    pub fn claim(env: Env, market: Address, owner: Address) -> Result<i128, Error> {
        let store = env.storage().persistent();
        let key = (market, owner.clone());
        let amount: i128 = store.get(&key).ok_or(Error::NoBond)?;
        store.remove(&key);
        TokenClient::new(&env, &Address::from_str(&env, USDC)).transfer(
            &env.current_contract_address(),
            owner,
            &amount,
        );
        Ok(amount)
    }
}
