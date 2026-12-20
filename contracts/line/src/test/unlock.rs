use super::*;

#[test]
fn ac06_unlock_errors() {
    let t = setup();
    let id = |q: &str| s(&t.env, q);
    let err = |q: &str| {
        t.line
            .try_unlock(&t.id, &id(q), &proof(&t.env))
            .unwrap_err()
            .unwrap()
    };
    assert_eq!(err("none"), Error::NotConfirmed);
    t.reg.put(&quake(&t.env, "weak", NOW * 1000, 49));
    assert_eq!(err("weak"), Error::BelowMagnitude);
    t.reg.put(&quake(&t.env, "pre", 999_999, 60));
    assert_eq!(err("pre"), Error::BeforeSince);
    t.reg
        .put(&quake(&t.env, "old", NOW * 1000 - 604_801_000, 60));
    assert_eq!(err("old"), Error::TooOld);
    assert_eq!(t.line.line(&t.id).open_until, 0);
    // a future quake counts as age 0 and unlocks
    t.reg.put(&quake(&t.env, "future", NOW * 1000 + 5_000, 60));
    t.line.unlock(&t.id, &id("future"), &proof(&t.env));
    assert_eq!(t.line.line(&t.id).open_until, NOW + 3600);
    // at exactly the age limit it is still fine
    t.reg
        .put(&quake(&t.env, "edge", NOW * 1000 - 604_800_000, 60));
    t.line.unlock(&t.id, &id("edge"), &proof(&t.env));
    assert_eq!(t.line.line(&t.id).open_until, NOW + 3600);
    // no home
    let l2 = t.line.create_line(&t.owner, &t.mom, &rule(), &USDC);
    let r = t.line.try_unlock(&l2, &id("edge"), &proof(&t.env));
    assert_eq!(r.unwrap_err().unwrap(), Error::NoHome);
}

#[test]
fn unlocked_event_marks_replay() {
    let t = setup();
    let id = t.line.address.clone();
    // older than the line: replay
    t.reg.put(&quake(&t.env, "old", NOW * 1000 - 60_000, 60));
    t.line.unlock(&t.id, &s(&t.env, "old"), &proof(&t.env));
    let ev = |q: &str, replay| Unlocked {
        line_id: t.id,
        quake_id: s(&t.env, q),
        open_until: NOW + 3600,
        replay,
    };
    assert_eq!(t.env.events().all(), [ev("old", true).to_xdr(&t.env, &id)]);
    // not older than the line: live
    t.reg.put(&quake(&t.env, "live", NOW * 1000, 60));
    t.line.unlock(&t.id, &s(&t.env, "live"), &proof(&t.env));
    assert_eq!(
        t.env.events().all(),
        [ev("live", false).to_xdr(&t.env, &id)]
    );
}

/// `unlock` against the real quake-registry contract, so a field drift between its `Quake` and
/// the copy in `lib.rs` breaks here and not on testnet.
#[test]
fn unlock_against_real_registry() {
    use quake_registry::{QuakeRegistry, QuakeRegistryClient, Reading};
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let (usgs, emsc) = (Address::generate(&env), Address::generate(&env));
    let mut w = soroban_sdk::Map::new(&env);
    w.set(usgs.clone(), symbol_short!("usgs"));
    w.set(emsc.clone(), symbol_short!("emsc"));
    let reg_id = env.register(QuakeRegistry, (Address::generate(&env), w, 2u32));
    let reg = QuakeRegistryClient::new(&env, &reg_id);
    let fx = env.register(MockFx, ());
    let id = env.register(
        Line,
        (
            Address::generate(&env),
            Address::generate(&env),
            &reg_id,
            &fx,
            Address::generate(&env),
            vk(&env),
        ),
    );
    let line = LineClient::new(&env, &id);
    let lid = line.create_line(
        &Address::generate(&env),
        &Address::generate(&env),
        &rule(),
        &USDC,
    );
    line.set_home(&lid, &BytesN::from_array(&env, &[7; 32]));
    let q = s(&env, "q1");
    let reading = |feed: Symbol, src: &str| Reading {
        quake_id: q.clone(),
        feed,
        source_id: s(&env, src),
        author: symbol_short!("us"),
        time_ms: NOW * 1000 - 60_000,
        lat_e6: 14_000_000,
        lon_e6: 121_000_000,
        depth_m: 10_000,
        mag_x10: 60,
    };
    reg.attest(&usgs, &reading(symbol_short!("usgs"), "q1"));
    // one feed is not a quorum: not confirmed yet
    let r = line.try_unlock(&lid, &q, &proof(&env));
    assert_eq!(r.unwrap_err().unwrap(), Error::NotConfirmed);
    reg.attest(&emsc, &reading(symbol_short!("emsc"), "e1"));
    line.unlock(&lid, &q, &proof(&env));
    assert_eq!(line.line(&lid).open_until, NOW + 3600);
}
