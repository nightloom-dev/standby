extern crate std;
use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _},
    Env, Event as _,
};

struct T {
    env: Env,
    c: QuakeRegistryClient<'static>,
    usgs: Address,
    emsc: Address,
}

fn setup(threshold: u32) -> T {
    let env = Env::default();
    env.mock_all_auths();
    let (usgs, emsc) = (Address::generate(&env), Address::generate(&env));
    let mut w = Map::new(&env);
    w.set(usgs.clone(), symbol_short!("usgs"));
    w.set(emsc.clone(), symbol_short!("emsc"));
    let id = env.register(QuakeRegistry, (Address::generate(&env), w, threshold));
    let c = QuakeRegistryClient::new(&env, &id);
    T { env, c, usgs, emsc }
}

fn rd(env: &Env, id: &str, feed: Symbol, src: &str) -> Reading {
    Reading {
        quake_id: String::from_str(env, id),
        feed,
        source_id: String::from_str(env, src),
        author: symbol_short!("us"),
        time_ms: 1_000_000,
        lat_e6: 5_812_300,
        lon_e6: -125_250_000,
        depth_m: 10_000,
        mag_x10: 49,
    }
}

fn qid(t: &T, id: &str) -> String {
    String::from_str(&t.env, id)
}

fn with_usgs(threshold: u32) -> T {
    let t = setup(threshold);
    t.c.attest(&t.usgs, &rd(&t.env, "q1", symbol_short!("usgs"), "q1"));
    t
}

#[test]
fn two_feeds_agree_confirm() {
    let t = with_usgs(2);
    assert!(t.c.get(&qid(&t, "q1")).is_none());
    let mut e = rd(&t.env, "q1", symbol_short!("emsc"), "e1");
    e.time_ms += 60_000;
    e.lat_e6 -= 1_000_000;
    e.mag_x10 += 5;
    e.depth_m = 99; // not compared
    t.c.attest(&t.emsc, &e);
    let q = t.c.get(&qid(&t, "q1")).unwrap();
    assert_eq!((q.depth_m, q.mag_x10, q.time_ms), (10_000, 49, 1_000_000));
    let r = t.c.readings(&qid(&t, "q1"));
    assert_eq!(
        (r.len(), r.get(0).unwrap().feed),
        (2, symbol_short!("usgs"))
    );
}

#[test]
fn one_feed_not_confirmed() {
    let t = with_usgs(2);
    assert!(t.c.get(&qid(&t, "q1")).is_none());
    assert_eq!(t.c.readings(&qid(&t, "q1")).len(), 1);
    assert_eq!(t.c.readings(&qid(&t, "none")).len(), 0);
}

#[test]
fn threshold_one_usgs_only() {
    let t = with_usgs(1);
    assert!(t.c.get(&qid(&t, "q1")).is_some());
}

#[test]
fn disagreeing_reading_refused() {
    let t = with_usgs(2);
    let base = rd(&t.env, "q1", symbol_short!("emsc"), "e1");
    let mut cases = std::vec![base.clone(), base.clone(), base.clone(), base];
    cases[0].time_ms += 60_001;
    cases[1].lat_e6 += 1_000_001;
    cases[2].lon_e6 += 1_000_001;
    cases[3].mag_x10 += 6;
    for r in cases {
        assert_eq!(t.c.try_attest(&t.emsc, &r), Err(Ok(Error::Disagree)));
    }
    assert!(t.c.get(&qid(&t, "q1")).is_none());
    assert_eq!(t.c.readings(&qid(&t, "q1")).len(), 1);
}

#[test]
fn emsc_without_primary_refused() {
    let t = setup(2);
    let e = rd(&t.env, "q1", symbol_short!("emsc"), "e1");
    assert_eq!(t.c.try_attest(&t.emsc, &e), Err(Ok(Error::NoPrimary)));
}

#[test]
fn non_watcher_and_wrong_feed_refused() {
    let t = setup(2);
    let u = rd(&t.env, "q1", symbol_short!("usgs"), "q1");
    let stranger = Address::generate(&t.env);
    assert_eq!(
        t.c.try_attest(&stranger, &u),
        Err(Ok(Error::UnknownWatcher))
    );
    assert_eq!(t.c.try_attest(&t.emsc, &u), Err(Ok(Error::WrongFeed)));
}

#[test]
fn same_emsc_source_under_second_quake_refused() {
    let t = setup(2);
    for id in ["q1", "q2"] {
        t.c.attest(&t.usgs, &rd(&t.env, id, symbol_short!("usgs"), id));
    }
    t.c.attest(&t.emsc, &rd(&t.env, "q1", symbol_short!("emsc"), "e1"));
    let again = rd(&t.env, "q2", symbol_short!("emsc"), "e1");
    assert_eq!(t.c.try_attest(&t.emsc, &again), Err(Ok(Error::Disagree)));
    assert!(t.c.get(&qid(&t, "q2")).is_none());
    assert_eq!(t.c.readings(&qid(&t, "q2")).len(), 1);
}

#[test]
fn first_reading_wins() {
    let t = with_usgs(2);
    let mut rev = rd(&t.env, "q1", symbol_short!("usgs"), "q1");
    rev.mag_x10 = 70;
    t.c.attest(&t.usgs, &rev);
    assert_eq!(t.c.readings(&qid(&t, "q1")).get(0).unwrap().mag_x10, 49);
}

#[test]
#[should_panic]
fn lat_out_of_range_traps() {
    let t = setup(1);
    let mut u = rd(&t.env, "q1", symbol_short!("usgs"), "q1");
    u.lat_e6 = 90_000_001;
    t.c.attest(&t.usgs, &u);
}

#[test]
#[should_panic]
fn zero_threshold_traps() {
    setup(0);
}

#[test]
fn events_attested_then_confirmed_once() {
    let t = setup(2);
    let id = &t.c.address;
    let attested = |feed, src| Attested {
        quake_id: qid(&t, "q1"),
        feed,
        source_id: String::from_str(&t.env, src),
    };

    t.c.attest(&t.usgs, &rd(&t.env, "q1", symbol_short!("usgs"), "q1"));
    assert_eq!(
        t.env.events().all(),
        [attested(symbol_short!("usgs"), "q1").to_xdr(&t.env, id)]
    );

    t.c.attest(&t.emsc, &rd(&t.env, "q1", symbol_short!("emsc"), "e1"));
    let emitted = t.env.events().all(); // events() only holds the last invocation
    let confirmed = Confirmed {
        quake_id: qid(&t, "q1"),
        quake: t.c.get(&qid(&t, "q1")).unwrap(),
    };
    assert_eq!(
        emitted,
        [
            attested(symbol_short!("emsc"), "e1").to_xdr(&t.env, id),
            confirmed.to_xdr(&t.env, id)
        ]
    );

    // Duplicate feed is a no-op: no event.
    t.c.attest(&t.emsc, &rd(&t.env, "q1", symbol_short!("emsc"), "e1"));
    assert_eq!(t.env.events().all().events().len(), 0);
}

#[test]
#[should_panic]
fn lon_out_of_range_traps() {
    let t = setup(1);
    let mut u = rd(&t.env, "q1", symbol_short!("usgs"), "q1");
    u.lon_e6 = 180_000_001;
    t.c.attest(&t.usgs, &u);
}

/// standby-02l: an attest one ledger after another must not extend the entries it touches or the
/// instance, or the execution pays a TTL fee the simulation never priced.
#[test]
fn attest_next_ledger_changes_no_ttl() {
    use soroban_sdk::testutils::{
        storage::{Instance as _, Persistent as _},
        Ledger as _,
    };
    let t = with_usgs(2);
    let rkey = Key::Readings(qid(&t, "q1"));
    let ttls = |t: &T| {
        t.env.as_contract(&t.c.address, || {
            [
                t.env.storage().persistent().get_ttl(&rkey),
                t.env.storage().instance().get_ttl(),
            ]
        })
    };
    let [entry, inst] = ttls(&t);
    assert!(entry >= TTL && inst >= TTL);
    t.env.ledger().with_mut(|l| l.sequence_number += 1);
    t.c.attest(&t.emsc, &rd(&t.env, "q1", symbol_short!("emsc"), "e1"));
    assert_eq!(ttls(&t), [entry - 1, inst - 1]);
}
