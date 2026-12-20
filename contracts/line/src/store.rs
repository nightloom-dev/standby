use crate::types::*;
use soroban_sdk::{Address, Env, Symbol};

/// 30 days of ledgers (5 s each).
pub(crate) const TTL: u32 = 30 * 17_280;
/// standby-02l: extend to more than the threshold. With threshold == extend_to an entry written in
/// ledger L is not extended by a simulation at L but is by the execution at L+1, which then pays a
/// TTL write fee the simulation never priced. 31 days; testnet max_entry_ttl is 3110400.
// ponytail: once a day per entry the threshold crossing can still fall between the simulation and
// the execution (one-ledger window); a retry re-simulates.
pub(crate) const TTL_EXTEND_TO: u32 = TTL + 17_280;
pub(crate) const RATE_MAX_AGE_S: u64 = 900;
pub(crate) const PRICE_SCALE: i128 = 100_000_000_000_000;
/// `share-split` works on slices and the contract has no allocator.
// ponytail: fixed buffer; raise it (or add a `join` error) if a line needs more payers.
pub(crate) const MAX_PAYERS: u32 = 8;

pub(crate) fn cfg(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

pub(crate) fn load(env: &Env, id: u32) -> Result<LineRec, Error> {
    env.storage()
        .persistent()
        .get(&Key::Line(id))
        .ok_or(Error::NotFound)
}

pub(crate) fn save(env: &Env, id: u32, l: &LineRec) {
    let key = Key::Line(id);
    env.storage().persistent().set(&key, l);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL, TTL_EXTEND_TO);
    env.storage().instance().extend_ttl(TTL, TTL_EXTEND_TO);
}

pub(crate) fn next_id(env: &Env, key: Key) -> u32 {
    let id: u32 = env.storage().instance().get(&key).unwrap();
    env.storage().instance().set(&key, &(id + 1));
    id
}

pub(crate) fn price(env: &Env, fx: &Address, currency: &Symbol) -> Result<PriceData, Error> {
    FxClient::new(env, fx)
        .lastprice(&Asset::Other(currency.clone()))
        .ok_or(Error::UnknownCurrency)
}

pub(crate) fn cap_usdc(env: &Env, fx: &Address, cap: &Cap) -> Result<i128, Error> {
    if cap.currency == Symbol::new(env, "USD") {
        return Ok(cap.amount);
    }
    let p = price(env, fx, &cap.currency)?;
    if env.ledger().timestamp().saturating_sub(p.timestamp) > RATE_MAX_AGE_S {
        return Err(Error::StaleRate);
    }
    Ok(cap.amount * p.price / PRICE_SCALE)
}
