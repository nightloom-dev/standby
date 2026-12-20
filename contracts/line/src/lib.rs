#![no_std]
//! Payout line (docs/architecture/contracts/line.md). Currently runs in quorum-only unlock mode (ADR-0005): `unlock` accepts a `Proof` argument
//! without verifying it on-chain until Groth16 zone verification is enabled.
use share_split::{split, Split};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    Address, BytesN, Env, String, Symbol, Vec, U256,
};
pub use zone_check::{Proof, VerificationKey};

/// 30 days of ledgers (5 s each).
const TTL: u32 = 30 * 17_280;
const RATE_MAX_AGE_S: u64 = 900;
const PRICE_SCALE: i128 = 100_000_000_000_000;
/// `share-split` works on slices and the contract has no allocator.
// Fixed buffer size; raise it (or add a `join` error) if a line needs more payers.
const MAX_PAYERS: u32 = 8;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rule {
    pub min_mag_x10: u32,
    pub radius_km: u32,
    pub open_secs: u64,
    pub since_ms: u64,
    pub max_age_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cap {
    pub currency: Symbol,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Share {
    pub payer: Address,
    pub amount: i128,
    pub fair: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payer {
    pub payer: Address,
    pub weight_bps: u32,
    pub cap: Cap,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LineView {
    pub line_id: u32,
    pub owner: Address,
    pub recipient: Address,
    pub rule: Rule,
    pub limit: i128,
    pub used: i128,
    pub home: Option<BytesN<32>>,
    pub created_ms: u64,
    pub open_until: u64,
    pub payers: Vec<Payer>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SpendStatus {
    Pending = 0,
    Paid = 1,
    Refunded = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendView {
    pub spend_id: u32,
    pub line_id: u32,
    pub amount: i128,
    pub order_ref: String,
    pub shares: Vec<Share>,
    pub status: SpendStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LedgerEntry {
    pub payer: Address,
    pub drawn: i128,
    pub delta: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    NoHome = 2,
    NotConfirmed = 3,
    BelowMagnitude = 4,
    BeforeSince = 5,
    TooOld = 6,
    BadProof = 7,
    LineClosed = 8,
    OverLimit = 9,
    InsufficientLine = 10,
    StaleRate = 11,
    UnknownCurrency = 12,
    AlreadySettled = 13,
}

/// Same fields as `quake-registry`'s `Quake` (a contracttype is a map by field name).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quake {
    pub mag_x10: u32,
    pub depth_m: u32,
    pub quake_id: String,
    pub time_ms: u64,
    pub lat_e6: i32,
    pub lon_e6: i32,
}

#[contractclient(name = "RegistryClient")]
pub trait Registry {
    fn get(env: Env, quake_id: String) -> Option<Quake>;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "FxClient")]
pub trait Fx {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

#[contracttype]
#[derive(Clone)]
struct Config {
    admin: Address,
    usdc: Address,
    registry: Address,
    fx: Address,
    settlement: Address,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Config,
    Vk,
    NextLine,
    NextSpend,
    Line(u32),
    Spend(u32),
    Order(String),
}

#[contracttype]
#[derive(Clone)]
struct PayerState {
    payer: Address,
    weight_bps: u32,
    cap: Cap,
    drawn: i128,
    delta: i128,
}

#[contracttype]
#[derive(Clone)]
struct LineRec {
    owner: Address,
    recipient: Address,
    rule: Rule,
    limit: i128,
    used: i128,
    home: Option<BytesN<32>>,
    created_ms: u64,
    open_until: u64,
    payers: Vec<PayerState>,
}

#[contractevent(topics = ["line_created"])]
struct LineCreated {
    #[topic]
    line_id: u32,
    owner: Address,
    recipient: Address,
    rule: Rule,
    limit: i128,
    created_ms: u64,
}

#[contractevent(topics = ["joined"])]
struct Joined {
    #[topic]
    line_id: u32,
    payer: Address,
    weight_bps: u32,
    cap: Cap,
    allowance: i128,
    live_until_ledger: u32,
}

#[contractevent(topics = ["home_set"])]
struct HomeSet {
    #[topic]
    line_id: u32,
    commitment: BytesN<32>,
}

#[contractevent(topics = ["unlocked"])]
struct Unlocked {
    #[topic]
    line_id: u32,
    quake_id: String,
    open_until: u64,
    replay: bool,
}

#[contractevent(topics = ["spent"])]
struct Spent {
    #[topic]
    line_id: u32,
    spend_id: u32,
    shares: Vec<Share>,
    order_ref: String,
}

#[contractevent(topics = ["settled"])]
struct Settled {
    #[topic]
    line_id: u32,
    spend_id: u32,
    paid: bool,
}

fn cfg(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn load(env: &Env, id: u32) -> Result<LineRec, Error> {
    env.storage()
        .persistent()
        .get(&Key::Line(id))
        .ok_or(Error::NotFound)
}

fn save(env: &Env, id: u32, l: &LineRec) {
    let key = Key::Line(id);
    env.storage().persistent().set(&key, l);
    env.storage().persistent().extend_ttl(&key, TTL, TTL);
    env.storage().instance().extend_ttl(TTL, TTL);
}

fn next_id(env: &Env, key: Key) -> u32 {
    let id: u32 = env.storage().instance().get(&key).unwrap();
    env.storage().instance().set(&key, &(id + 1));
    id
}

fn price(env: &Env, fx: &Address, currency: &Symbol) -> Result<PriceData, Error> {
    FxClient::new(env, fx)
        .lastprice(&Asset::Other(currency.clone()))
        .ok_or(Error::UnknownCurrency)
}

fn cap_usdc(env: &Env, fx: &Address, cap: &Cap) -> Result<i128, Error> {
    if cap.currency == Symbol::new(env, "USD") {
        return Ok(cap.amount);
    }
    let p = price(env, fx, &cap.currency)?;
    if env.ledger().timestamp().saturating_sub(p.timestamp) > RATE_MAX_AGE_S {
        return Err(Error::StaleRate);
    }
    Ok(cap.amount * p.price / PRICE_SCALE)
}

/// Steps 1–4 of `spend` (line.md §3): the shares, nothing moves.
fn plan(env: &Env, c: &Config, l: &LineRec, amount: i128) -> Result<Vec<Share>, Error> {
    assert!(amount > 0, "amount <= 0");
    if env.ledger().timestamp() >= l.open_until {
        return Err(Error::LineClosed);
    }
    if l.used + amount > l.limit {
        return Err(Error::OverLimit);
    }
    let usdc = token::TokenClient::new(env, &c.usdc);
    let me = env.current_contract_address();
    let n = l.payers.len() as usize;
    let (mut weights, mut rooms) = ([0u32; MAX_PAYERS as usize], [0i128; MAX_PAYERS as usize]);
    for (i, p) in l.payers.iter().enumerate() {
        let cap = cap_usdc(env, &c.fx, &p.cap)?;
        let room = (cap - p.drawn)
            .min(usdc.balance(&p.payer))
            .min(usdc.allowance(&p.payer, &me));
        weights[i] = p.weight_bps;
        rooms[i] = room.max(0);
    }
    let mut out = [Split::default(); MAX_PAYERS as usize];
    split(amount, &weights[..n], &rooms[..n], &mut out[..n])
        .map_err(|_| Error::InsufficientLine)?;
    let mut shares = Vec::new(env);
    for (p, s) in l.payers.iter().zip(out) {
        shares.push_back(Share {
            payer: p.payer,
            amount: s.amount,
            fair: s.fair,
        });
    }
    Ok(shares)
}

/// Adds `sign × share` to `used`, `drawn` and `delta` (step 6 of `spend`, reversed by a refund).
fn book(l: &mut LineRec, shares: &Vec<Share>, amount: i128, sign: i128) {
    l.used += sign * amount;
    for s in shares.iter() {
        let i = l.payers.iter().position(|p| p.payer == s.payer).unwrap() as u32;
        let mut p = l.payers.get(i).unwrap();
        p.drawn += sign * s.amount;
        p.delta += sign * (s.amount - s.fair);
        l.payers.set(i, p);
    }
}

#[contract]
pub struct Line;

#[contractimpl]
impl Line {
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        registry: Address,
        fx: Address,
        settlement: Address,
        vk: VerificationKey,
    ) {
        let s = env.storage().instance();
        s.set(
            &Key::Config,
            &Config {
                admin,
                usdc,
                registry,
                fx,
                settlement,
            },
        );
        s.set(&Key::Vk, &vk);
        s.set(&Key::NextLine, &1u32);
        s.set(&Key::NextSpend, &1u32);
        s.extend_ttl(TTL, TTL);
    }

    pub fn create_line(
        env: Env,
        owner: Address,
        recipient: Address,
        rule: Rule,
        limit: i128,
    ) -> u32 {
        owner.require_auth();
        assert!(limit > 0, "limit <= 0");
        let line_id = next_id(&env, Key::NextLine);
        let created_ms = env.ledger().timestamp() * 1000;
        let l = LineRec {
            owner: owner.clone(),
            recipient: recipient.clone(),
            rule: rule.clone(),
            limit,
            used: 0,
            home: None,
            created_ms,
            open_until: 0,
            payers: Vec::new(&env),
        };
        save(&env, line_id, &l);
        LineCreated {
            line_id,
            owner,
            recipient,
            rule,
            limit,
            created_ms,
        }
        .publish(&env);
        line_id
    }

    pub fn join(
        env: Env,
        line_id: u32,
        payer: Address,
        weight_bps: u32,
        cap: Cap,
        allowance: i128,
        live_until_ledger: u32,
    ) -> Result<(), Error> {
        payer.require_auth();
        assert!(
            (1..=10_000).contains(&weight_bps),
            "weight_bps out of range"
        );
        assert!(cap.amount > 0 && allowance >= 0, "bad cap or allowance");
        let mut l = load(&env, line_id)?;
        let c = cfg(&env);
        if cap.currency != Symbol::new(&env, "USD") {
            price(&env, &c.fx, &cap.currency)?;
        }
        token::TokenClient::new(&env, &c.usdc).approve(
            &payer,
            &env.current_contract_address(),
            &allowance,
            &live_until_ledger,
        );
        let at = l.payers.iter().position(|p| p.payer == payer);
        let mut st = PayerState {
            payer: payer.clone(),
            weight_bps,
            cap: cap.clone(),
            drawn: 0,
            delta: 0,
        };
        match at {
            Some(i) => {
                let old = l.payers.get(i as u32).unwrap();
                st.drawn = old.drawn;
                st.delta = old.delta;
                l.payers.set(i as u32, st);
            }
            None => {
                assert!(l.payers.len() < MAX_PAYERS, "too many payers");
                l.payers.push_back(st);
            }
        }
        save(&env, line_id, &l);
        Joined {
            line_id,
            payer,
            weight_bps,
            cap,
            allowance,
            live_until_ledger,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_home(env: Env, line_id: u32, commitment: BytesN<32>) -> Result<(), Error> {
        let mut l = load(&env, line_id)?;
        l.recipient.require_auth();
        l.home = Some(commitment.clone());
        save(&env, line_id, &l);
        HomeSet {
            line_id,
            commitment,
        }
        .publish(&env);
        Ok(())
    }

    /// N4 fills this in (zone-proof.md §2); until then it only runs the checks of line.md §3.
    pub fn zone_inputs(env: Env, line_id: u32, quake_id: String) -> Result<Vec<U256>, Error> {
        let l = load(&env, line_id)?;
        l.home.ok_or(Error::NoHome)?;
        RegistryClient::new(&env, &cfg(&env).registry)
            .get(&quake_id)
            .ok_or(Error::NotConfirmed)?;
        Ok(Vec::new(&env))
    }

    // Note: `_proof` is ignored in quorum-only unlock mode (ADR-0005).
    pub fn unlock(env: Env, line_id: u32, quake_id: String, _proof: Proof) -> Result<(), Error> {
        let mut l = load(&env, line_id)?;
        l.home.as_ref().ok_or(Error::NoHome)?;
        let q = RegistryClient::new(&env, &cfg(&env).registry)
            .get(&quake_id)
            .ok_or(Error::NotConfirmed)?;
        if q.mag_x10 < l.rule.min_mag_x10 {
            return Err(Error::BelowMagnitude);
        }
        if q.time_ms < l.rule.since_ms {
            return Err(Error::BeforeSince);
        }
        let now_s = env.ledger().timestamp();
        if (now_s * 1000).saturating_sub(q.time_ms) > l.rule.max_age_secs * 1000 {
            return Err(Error::TooOld);
        }
        l.open_until = now_s + l.rule.open_secs;
        let replay = q.time_ms < l.created_ms;
        save(&env, line_id, &l);
        Unlocked {
            line_id,
            quake_id,
            open_until: l.open_until,
            replay,
        }
        .publish(&env);
        Ok(())
    }

    pub fn preview(env: Env, line_id: u32, amount: i128) -> Result<Vec<Share>, Error> {
        let l = load(&env, line_id)?;
        plan(&env, &cfg(&env), &l, amount)
    }

    pub fn spend(env: Env, line_id: u32, amount: i128, order_ref: String) -> Result<u32, Error> {
        let mut l = load(&env, line_id)?;
        l.recipient.require_auth();
        // The server pays only the first spend per order; a repeat traps (no error code, line.md §3).
        assert!(
            !env.storage()
                .persistent()
                .has(&Key::Order(order_ref.clone())),
            "order_ref already spent"
        );
        let c = cfg(&env);
        let shares = plan(&env, &c, &l, amount)?;
        let usdc = token::TokenClient::new(&env, &c.usdc);
        let me = env.current_contract_address();
        for s in shares.iter().filter(|s| s.amount > 0) {
            usdc.transfer_from(&me, &s.payer, &c.settlement, &s.amount);
        }
        book(&mut l, &shares, amount, 1);
        save(&env, line_id, &l);
        let spend_id = next_id(&env, Key::NextSpend);
        let sp = SpendView {
            spend_id,
            line_id,
            amount,
            order_ref: order_ref.clone(),
            shares: shares.clone(),
            status: SpendStatus::Pending,
        };
        let store = env.storage().persistent();
        store.set(&Key::Spend(spend_id), &sp);
        store.extend_ttl(&Key::Spend(spend_id), TTL, TTL);
        store.set(&Key::Order(order_ref.clone()), &spend_id);
        store.extend_ttl(&Key::Order(order_ref.clone()), TTL, TTL);
        Spent {
            line_id,
            spend_id,
            shares,
            order_ref,
        }
        .publish(&env);
        Ok(spend_id)
    }

    pub fn settle(env: Env, spend_id: u32, paid: bool) -> Result<(), Error> {
        let c = cfg(&env);
        c.settlement.require_auth();
        let key = Key::Spend(spend_id);
        let mut sp: SpendView = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::NotFound)?;
        if sp.status != SpendStatus::Pending {
            return Err(Error::AlreadySettled);
        }
        if paid {
            sp.status = SpendStatus::Paid;
        } else {
            let usdc = token::TokenClient::new(&env, &c.usdc);
            for s in sp.shares.iter().filter(|s| s.amount > 0) {
                usdc.transfer(&c.settlement, &s.payer, &s.amount);
            }
            let mut l = load(&env, sp.line_id)?;
            book(&mut l, &sp.shares, sp.amount, -1);
            save(&env, sp.line_id, &l);
            sp.status = SpendStatus::Refunded;
        }
        env.storage().persistent().set(&key, &sp);
        env.storage().persistent().extend_ttl(&key, TTL, TTL);
        env.storage().instance().extend_ttl(TTL, TTL);
        Settled {
            line_id: sp.line_id,
            spend_id,
            paid,
        }
        .publish(&env);
        Ok(())
    }

    pub fn line(env: Env, line_id: u32) -> Result<LineView, Error> {
        let l = load(&env, line_id)?;
        let mut payers = Vec::new(&env);
        for p in l.payers.iter() {
            payers.push_back(Payer {
                payer: p.payer,
                weight_bps: p.weight_bps,
                cap: p.cap,
            });
        }
        Ok(LineView {
            line_id,
            owner: l.owner,
            recipient: l.recipient,
            rule: l.rule,
            limit: l.limit,
            used: l.used,
            home: l.home,
            created_ms: l.created_ms,
            open_until: l.open_until,
            payers,
        })
    }

    pub fn spend_of(env: Env, spend_id: u32) -> Result<SpendView, Error> {
        env.storage()
            .persistent()
            .get(&Key::Spend(spend_id))
            .ok_or(Error::NotFound)
    }

    pub fn ledger(env: Env, line_id: u32) -> Result<Vec<LedgerEntry>, Error> {
        let l = load(&env, line_id)?;
        let mut out = Vec::new(&env);
        for p in l.payers.iter() {
            out.push_back(LedgerEntry {
                payer: p.payer,
                drawn: p.drawn,
                delta: p.delta,
            });
        }
        Ok(out)
    }
}

#[cfg(test)]
mod test;
