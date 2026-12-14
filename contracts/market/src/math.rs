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
pub enum MathError {
    SupplyLimit,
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

pub fn covers_open_claims(book: Book) -> bool {
    book.supply.yes == book.backing && book.supply.no == book.backing
}
