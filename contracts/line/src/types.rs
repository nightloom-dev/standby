use soroban_sdk::{
    contractclient, contracterror, contracttype, Address, BytesN, Env, String, Symbol, Vec,
};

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
pub(crate) struct Config {
    pub(crate) admin: Address,
    pub(crate) usdc: Address,
    pub(crate) registry: Address,
    pub(crate) fx: Address,
    pub(crate) settlement: Address,
}

#[contracttype]
#[derive(Clone)]
pub(crate) enum Key {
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
pub(crate) struct PayerState {
    pub(crate) payer: Address,
    pub(crate) weight_bps: u32,
    pub(crate) cap: Cap,
    pub(crate) drawn: i128,
    pub(crate) delta: i128,
}

#[contracttype]
#[derive(Clone)]
pub(crate) struct LineRec {
    pub(crate) owner: Address,
    pub(crate) recipient: Address,
    pub(crate) rule: Rule,
    pub(crate) limit: i128,
    pub(crate) used: i128,
    pub(crate) home: Option<BytesN<32>>,
    pub(crate) created_ms: u64,
    pub(crate) open_until: u64,
    pub(crate) payers: Vec<PayerState>,
}
