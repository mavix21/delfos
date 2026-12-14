pub const MAX_SUPPLY: u128 = 1 << 60;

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
pub enum MathError {
    SupplyLimit,
    InsufficientPosition,
    EmptyPosition,
    Arithmetic,
    Invariant,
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
