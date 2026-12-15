pub const GRID: u64 = 300;
pub const ROUND_LENGTHS: [u64; 2] = [300, 900];
pub const OPENING_WINDOW: u64 = 90;
pub const CAPTURE_GRACE: u64 = 900;
pub const LOOKBACK: u64 = 300;
pub const BAND_BPS: u32 = 150;
pub const MAX_PRIMARY: u128 = u128::MAX / BPS;

const BPS: u128 = 10_000;
const UNITS_PER_PRIMARY_RAW: u128 = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Slot {
    pub at: u64,
    pub opening_ends: u64,
    pub capture_ends: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Schedule {
    pub start: Slot,
    pub end: Slot,
}

impl Slot {
    pub fn new(at: u64) -> Option<Self> {
        if at == 0 || !at.is_multiple_of(GRID) {
            return None;
        }

        Some(Self {
            at,
            opening_ends: at.checked_add(OPENING_WINDOW)?,
            capture_ends: at.checked_add(CAPTURE_GRACE)?,
        })
    }
}

impl Schedule {
    pub fn new(start: u64, length: u64) -> Option<Self> {
        if !ROUND_LENGTHS.contains(&length) {
            return None;
        }

        Some(Self {
            start: Slot::new(start)?,
            end: Slot::new(start.checked_add(length)?)?,
        })
    }
}

pub fn primary_units(raw: i128) -> Option<u128> {
    u128::try_from(raw)
        .ok()
        .filter(|raw| *raw > 0)?
        .checked_mul(UNITS_PER_PRIMARY_RAW)
        .filter(|units| *units <= MAX_PRIMARY)
}

pub fn diverges(primary: u128, check: u128) -> Option<bool> {
    let tolerance = primary.checked_mul(u128::from(BAND_BPS))? / BPS;

    Some(primary.abs_diff(check) > tolerance)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Freshness {
    Fresh,
    Future,
    Stale,
    Late,
}

pub fn freshness(observed: u128, at: u64, now: u64, units_per_second: u128) -> Freshness {
    let scaled = |seconds: u128| seconds.saturating_mul(units_per_second);

    if observed > scaled(u128::from(now)) {
        Freshness::Future
    } else if observed < scaled(u128::from(at.saturating_sub(LOOKBACK))) {
        Freshness::Stale
    } else if observed >= scaled(u128::from(at) + u128::from(OPENING_WINDOW)) {
        Freshness::Late
    } else {
        Freshness::Fresh
    }
}

pub fn closed_higher(opening: i128, closing: i128) -> bool {
    closing > opening
}
