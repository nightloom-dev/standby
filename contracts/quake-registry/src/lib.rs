#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, symbol_short, Address, Env,
    Map, String, Symbol, Vec,
};

/// 30 days of ledgers (5 s each).
const TTL: u32 = 30 * 17_280;
/// standby-02l: extend to more than the threshold, so a simulation and the execution one ledger
/// later see the same TTL work (see contracts/line/src/store.rs).
// ponytail: once a day per entry the threshold crossing can still fall between the simulation and
// the execution (one-ledger window); a retry re-simulates.
const TTL_EXTEND_TO: u32 = TTL + 17_280;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reading {
    pub quake_id: String,
    pub feed: Symbol,
    pub source_id: String,
    pub author: Symbol,
    pub time_ms: u64,
    pub lat_e6: i32,
    pub lon_e6: i32,
    pub depth_m: u32,
    pub mag_x10: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quake {
    pub quake_id: String,
    pub time_ms: u64,
    pub lat_e6: i32,
    pub lon_e6: i32,
    pub depth_m: u32,
    pub mag_x10: u32,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    UnknownWatcher = 1,
    WrongFeed = 2,
    NoPrimary = 3,
    Disagree = 4,
}

#[contracttype]
enum Key {
    Admin,
    Watchers,
    Threshold,
    Readings(String),
    Quake(String),
    /// Non-USGS source id -> the quake it was stored under.
    Source(String),
}

#[contractevent(topics = ["attested"])]
struct Attested {
    #[topic]
    quake_id: String,
    feed: Symbol,
    source_id: String,
}

#[contractevent(topics = ["confirmed"])]
struct Confirmed {
    #[topic]
    quake_id: String,
    quake: Quake,
}

#[contract]
pub struct QuakeRegistry;

fn agrees(r: &Reading, p: &Reading) -> bool {
    r.time_ms.abs_diff(p.time_ms) <= 60_000
        && r.lat_e6.abs_diff(p.lat_e6) <= 1_000_000
        && r.lon_e6.abs_diff(p.lon_e6) <= 1_000_000
        && r.mag_x10.abs_diff(p.mag_x10) <= 5
}

#[contractimpl]
impl QuakeRegistry {
    pub fn __constructor(env: Env, admin: Address, watchers: Map<Address, Symbol>, threshold: u32) {
        assert!(threshold >= 1, "threshold is 0");
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Watchers, &watchers);
        s.set(&Key::Threshold, &threshold);
        s.extend_ttl(TTL, TTL_EXTEND_TO);
    }

    pub fn attest(env: Env, watcher: Address, reading: Reading) -> Result<(), Error> {
        watcher.require_auth();
        let inst = env.storage().instance();
        let watchers: Map<Address, Symbol> = inst.get(&Key::Watchers).unwrap();
        let feed = watchers.get(watcher).ok_or(Error::UnknownWatcher)?;
        if reading.feed != feed {
            return Err(Error::WrongFeed);
        }
        assert!(
            (-90_000_000..=90_000_000).contains(&reading.lat_e6),
            "lat out of range"
        );
        assert!(
            (-180_000_000..=180_000_000).contains(&reading.lon_e6),
            "lon out of range"
        );

        let store = env.storage().persistent();
        let rkey = Key::Readings(reading.quake_id.clone());
        let mut stored: Vec<Reading> = store.get(&rkey).unwrap_or(Vec::new(&env));
        if stored.iter().any(|r| r.feed == reading.feed) {
            return Ok(());
        }
        if reading.feed == symbol_short!("usgs") {
            stored.push_front(reading.clone());
        } else {
            let primary = stored
                .iter()
                .find(|r| r.feed == symbol_short!("usgs"))
                .ok_or(Error::NoPrimary)?;
            // One feed event may back one quake only; it is a disagreement.
            let skey = Key::Source(reading.source_id.clone());
            if !agrees(&reading, &primary)
                || store
                    .get::<_, String>(&skey)
                    .is_some_and(|q| q != reading.quake_id)
            {
                return Err(Error::Disagree);
            }
            store.set(&skey, &reading.quake_id);
            store.extend_ttl(&skey, TTL, TTL_EXTEND_TO);
            stored.push_back(reading.clone());
        }
        store.set(&rkey, &stored);
        store.extend_ttl(&rkey, TTL, TTL_EXTEND_TO);
        inst.extend_ttl(TTL, TTL_EXTEND_TO);
        Attested {
            quake_id: reading.quake_id.clone(),
            feed: reading.feed.clone(),
            source_id: reading.source_id.clone(),
        }
        .publish(&env);

        let threshold: u32 = inst.get(&Key::Threshold).unwrap();
        let qkey = Key::Quake(reading.quake_id.clone());
        if stored.len() >= threshold && !store.has(&qkey) {
            let p = stored.get(0).unwrap();
            let quake = Quake {
                quake_id: p.quake_id,
                time_ms: p.time_ms,
                lat_e6: p.lat_e6,
                lon_e6: p.lon_e6,
                depth_m: p.depth_m,
                mag_x10: p.mag_x10,
            };
            store.set(&qkey, &quake);
            store.extend_ttl(&qkey, TTL, TTL_EXTEND_TO);
            Confirmed {
                quake_id: reading.quake_id,
                quake,
            }
            .publish(&env);
        }
        Ok(())
    }

    pub fn get(env: Env, quake_id: String) -> Option<Quake> {
        env.storage().persistent().get(&Key::Quake(quake_id))
    }

    pub fn readings(env: Env, quake_id: String) -> Vec<Reading> {
        env.storage()
            .persistent()
            .get(&Key::Readings(quake_id))
            .unwrap_or(Vec::new(&env))
    }
}

#[cfg(test)]
mod test;
