use market::{Outcome, Resolution};

pub const OWNERS: usize = 4;

#[derive(Clone, Copy, Debug)]
pub enum SellSize {
    Exact(i128),
    Held(u32),
}

#[derive(Clone, Copy, Debug)]
pub enum Minimum {
    Loose,
    Exact,
    TooHigh,
    Unusable(i128),
}

#[derive(Clone, Copy, Debug)]
pub enum Deadline {
    Live,
    Now,
    BeyondCutoff,
}

#[derive(Clone, Copy, Debug)]
pub enum Operation {
    Buy {
        owner: usize,
        outcome: Outcome,
        size: i128,
        minimum: Minimum,
        deadline: Deadline,
    },
    Sell {
        owner: usize,
        outcome: Outcome,
        size: SellSize,
        minimum: Minimum,
        deadline: Deadline,
    },
    Reseed {
        amount: i128,
    },
    Split {
        owner: usize,
        amount: i128,
    },
    Merge {
        owner: usize,
        amount: i128,
    },
    MergeAll {
        owner: usize,
    },
    Donate {
        owner: usize,
        amount: i128,
    },
    Redeem {
        owner: usize,
    },
    RedeemFor {
        owner: usize,
    },
    RedeemPool,
    Resolve {
        result: Resolution,
    },
    Advance {
        seconds: u64,
    },
    Wait {
        until: u64,
    },
}
