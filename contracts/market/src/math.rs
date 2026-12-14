pub const MAX_SUPPLY: u128 = 1 << 60;
pub const BPS: u128 = 10_000;
pub const MAX_FEE_BPS: u32 = 500;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Shares {
    pub yes: u128,
    pub no: u128,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Book {
    pub supply: Shares,
    pub backing: u128,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Resolution {
    Yes,
    No,
    Void,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Yes,
    No,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Buy {
    pub book: Book,
    pub reserves: Shares,
    pub fee: u128,
    pub net: u128,
    pub shares_out: u128,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sell {
    pub book: Book,
    pub reserves: Shares,
    pub gross: u128,
    pub fee: u128,
    pub usdc_out: u128,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MathError {
    SupplyLimit,
    InsufficientPosition,
    EmptyPosition,
    Arithmetic,
    Invariant,
    DustTrade,
}

impl Outcome {
    pub fn other(self) -> Self {
        match self {
            Self::Yes => Self::No,
            Self::No => Self::Yes,
        }
    }
}

impl Shares {
    pub fn on(self, outcome: Outcome) -> u128 {
        match outcome {
            Outcome::Yes => self.yes,
            Outcome::No => self.no,
        }
    }

    pub fn with(self, outcome: Outcome, amount: u128) -> Self {
        match outcome {
            Outcome::Yes => Self {
                yes: amount,
                ..self
            },
            Outcome::No => Self { no: amount, ..self },
        }
    }
}

fn grow(total: u128, amount: u128) -> Result<u128, MathError> {
    let headroom = MAX_SUPPLY.checked_sub(total).ok_or(MathError::Invariant)?;

    if amount > headroom {
        return Err(MathError::SupplyLimit);
    }

    total.checked_add(amount).ok_or(MathError::Arithmetic)
}

pub fn issue(book: Book, holding: Shares, amount: u128) -> Result<(Book, Shares), MathError> {
    let book = Book {
        supply: Shares {
            yes: grow(book.supply.yes, amount)?,
            no: grow(book.supply.no, amount)?,
        },
        backing: grow(book.backing, amount)?,
    };
    let holding = Shares {
        yes: holding
            .yes
            .checked_add(amount)
            .ok_or(MathError::Arithmetic)?,
        no: holding
            .no
            .checked_add(amount)
            .ok_or(MathError::Arithmetic)?,
    };

    Ok((book, holding))
}

fn shrink(total: u128, amount: u128) -> Result<u128, MathError> {
    total.checked_sub(amount).ok_or(MathError::Invariant)
}

pub fn retire(book: Book, holding: Shares, amount: u128) -> Result<(Book, Shares), MathError> {
    let holding = Shares {
        yes: holding
            .yes
            .checked_sub(amount)
            .ok_or(MathError::InsufficientPosition)?,
        no: holding
            .no
            .checked_sub(amount)
            .ok_or(MathError::InsufficientPosition)?,
    };
    let book = Book {
        supply: Shares {
            yes: shrink(book.supply.yes, amount)?,
            no: shrink(book.supply.no, amount)?,
        },
        backing: shrink(book.backing, amount)?,
    };

    Ok((book, holding))
}

pub fn payout(holding: Shares, resolution: Resolution) -> Result<u128, MathError> {
    match resolution {
        Resolution::Yes => Ok(holding.yes),
        Resolution::No => Ok(holding.no),
        Resolution::Void => holding
            .yes
            .checked_add(holding.no)
            .and_then(|sum| sum.checked_div(2))
            .ok_or(MathError::Arithmetic),
    }
}

pub fn redeem(
    book: Book,
    holding: Shares,
    resolution: Resolution,
) -> Result<(Book, u128), MathError> {
    if holding == Shares::default() {
        return Err(MathError::EmptyPosition);
    }

    let paid = payout(holding, resolution)?;
    let book = Book {
        supply: Shares {
            yes: shrink(book.supply.yes, holding.yes)?,
            no: shrink(book.supply.no, holding.no)?,
        },
        backing: shrink(book.backing, paid)?,
    };

    Ok((book, paid))
}

pub fn covers_open_claims(book: Book) -> bool {
    book.supply.yes == book.backing && book.supply.no == book.backing
}

pub fn covers_final_claims(book: Book, resolution: Resolution) -> bool {
    let Shares { yes, no } = book.supply;

    match resolution {
        Resolution::Yes => yes <= book.backing,
        Resolution::No => no <= book.backing,
        Resolution::Void => yes
            .checked_add(no)
            .zip(book.backing.checked_mul(2))
            .is_some_and(|(owed, held)| owed <= held),
    }
}

pub fn fee(amount: u128, fee_bps: u32) -> Result<u128, MathError> {
    let scaled = amount
        .checked_mul(u128::from(fee_bps))
        .ok_or(MathError::Arithmetic)?;

    Ok(scaled.div_ceil(BPS))
}

fn product(reserves: Shares) -> Result<u128, MathError> {
    reserves
        .yes
        .checked_mul(reserves.no)
        .ok_or(MathError::Arithmetic)
}

fn require_pool(book: Book, reserves: Shares) -> Result<(), MathError> {
    let within = |reserve: u128| (1..=book.backing).contains(&reserve);
    let sound = covers_open_claims(book)
        && book.backing <= MAX_SUPPLY
        && within(reserves.yes)
        && within(reserves.no);

    if !sound {
        return Err(MathError::Invariant);
    }

    Ok(())
}

fn require_trade(book: Book, reserves: Shares, floor: u128) -> Result<(), MathError> {
    require_pool(book, reserves)?;

    if product(reserves)? < floor {
        return Err(MathError::Invariant);
    }

    Ok(())
}

pub fn buy(
    book: Book,
    reserves: Shares,
    outcome: Outcome,
    usdc_in: u128,
    fee_bps: u32,
) -> Result<Buy, MathError> {
    require_pool(book, reserves)?;

    let fee = fee(usdc_in, fee_bps)?;
    let net = usdc_in.checked_sub(fee).ok_or(MathError::Arithmetic)?;

    if net == 0 {
        return Err(MathError::DustTrade);
    }

    let (book, issued) = issue(book, reserves, net)?;
    let floor = product(reserves)?;
    let kept = floor.div_ceil(issued.on(outcome.other()));
    let shares_out = issued
        .on(outcome)
        .checked_sub(kept)
        .ok_or(MathError::Invariant)?;
    let reserves = issued.with(outcome, kept);

    require_trade(book, reserves, floor)?;

    Ok(Buy {
        book,
        reserves,
        fee,
        net,
        shares_out,
    })
}

fn ceil_sqrt(value: u128) -> Result<u128, MathError> {
    let root = value.isqrt();

    if root.checked_mul(root).ok_or(MathError::Arithmetic)? < value {
        return root.checked_add(1).ok_or(MathError::Arithmetic);
    }

    Ok(root)
}

fn largest_retirement(sum: u128, shares_in: u128, other: u128) -> Result<u128, MathError> {
    let square = sum.checked_mul(sum).ok_or(MathError::Arithmetic)?;
    let discriminant = shares_in
        .checked_mul(other)
        .and_then(|product| product.checked_mul(4))
        .and_then(|linear| square.checked_sub(linear))
        .ok_or(MathError::Arithmetic)?;

    sum.checked_sub(ceil_sqrt(discriminant)?)
        .and_then(|twice| twice.checked_div(2))
        .ok_or(MathError::Invariant)
}

pub fn sell(
    book: Book,
    reserves: Shares,
    outcome: Outcome,
    shares_in: u128,
    fee_bps: u32,
) -> Result<Sell, MathError> {
    require_pool(book, reserves)?;

    let selected = reserves.on(outcome);
    let other = reserves.on(outcome.other());
    let outside = shrink(book.backing, selected)?;

    if shares_in > outside {
        return Err(MathError::InsufficientPosition);
    }

    let floor = product(reserves)?;
    let enlarged = selected
        .checked_add(shares_in)
        .ok_or(MathError::Arithmetic)?;
    let sum = enlarged.checked_add(other).ok_or(MathError::Arithmetic)?;
    let gross = largest_retirement(sum, shares_in, other)?;

    if gross == 0 {
        return Err(MathError::DustTrade);
    }

    let (book, reserves) = retire(book, reserves.with(outcome, enlarged), gross)?;

    require_trade(book, reserves, floor)?;

    let fee = fee(gross, fee_bps)?;
    let usdc_out = gross.checked_sub(fee).ok_or(MathError::Arithmetic)?;

    if usdc_out == 0 {
        return Err(MathError::DustTrade);
    }

    Ok(Sell {
        book,
        reserves,
        gross,
        fee,
        usdc_out,
    })
}
