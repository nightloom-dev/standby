use crate::types::{Cap, Rule, Share};
use soroban_sdk::{contractevent, Address, BytesN, String, Vec};

#[contractevent(topics = ["line_created"])]
pub(crate) struct LineCreated {
    #[topic]
    pub(crate) line_id: u32,
    pub(crate) owner: Address,
    pub(crate) recipient: Address,
    pub(crate) rule: Rule,
    pub(crate) limit: i128,
    pub(crate) created_ms: u64,
}

#[contractevent(topics = ["joined"])]
pub(crate) struct Joined {
    #[topic]
    pub(crate) line_id: u32,
    pub(crate) payer: Address,
    pub(crate) weight_bps: u32,
    pub(crate) cap: Cap,
    pub(crate) allowance: i128,
    pub(crate) live_until_ledger: u32,
}

#[contractevent(topics = ["home_set"])]
pub(crate) struct HomeSet {
    #[topic]
    pub(crate) line_id: u32,
    pub(crate) commitment: BytesN<32>,
}

#[contractevent(topics = ["unlocked"])]
pub(crate) struct Unlocked {
    #[topic]
    pub(crate) line_id: u32,
    pub(crate) quake_id: String,
    pub(crate) open_until: u64,
    pub(crate) replay: bool,
}

#[contractevent(topics = ["spent"])]
pub(crate) struct Spent {
    #[topic]
    pub(crate) line_id: u32,
    pub(crate) spend_id: u32,
    pub(crate) shares: Vec<Share>,
    pub(crate) order_ref: String,
}

#[contractevent(topics = ["settled"])]
pub(crate) struct Settled {
    #[topic]
    pub(crate) line_id: u32,
    pub(crate) spend_id: u32,
    pub(crate) paid: bool,
}
