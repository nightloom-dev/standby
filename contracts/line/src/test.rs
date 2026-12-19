extern crate std;
use super::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Event,
};

const USDC: i128 = 10_000_000;
const NOW: u64 = 2_000_000;

#[contract]
struct MockRegistry;
#[contractimpl]
impl MockRegistry {
    pub fn put(env: Env, q: Quake) {
        env.storage().persistent().set(&q.quake_id.clone(), &q);
    }
    pub fn get(env: Env, quake_id: String) -> Option<Quake> {
        env.storage().persistent().get(&quake_id)
    }
}

#[contract]
struct MockFx;
#[contractimpl]
impl MockFx {
    pub fn put(env: Env, c: Symbol, p: PriceData) {
        env.storage().persistent().set(&c, &p);
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(c) => env.storage().persistent().get(&c),
            Asset::Stellar(_) => None,
        }
    }
}

struct T {
    env: Env,
    line: LineClient<'static>,
    usdc: TokenClient<'static>,
    reg: MockRegistryClient<'static>,
    fx: MockFxClient<'static>,
    owner: Address,
    mom: Address,
    settlement: Address,
    payers: [Address; 3],
    id: u32,
}

fn vk(env: &Env) -> VerificationKey {
    VerificationKey {
        alpha: BytesN::from_array(env, &[0; 64]),
        beta: BytesN::from_array(env, &[0; 128]),
        gamma: BytesN::from_array(env, &[0; 128]),
        delta: BytesN::from_array(env, &[0; 128]),
        ic: Vec::new(env),
    }
}

fn proof(env: &Env) -> Proof {
    Proof {
        a: BytesN::from_array(env, &[0; 64]),
        b: BytesN::from_array(env, &[0; 128]),
        c: BytesN::from_array(env, &[0; 64]),
    }
}

fn rule() -> Rule {
    Rule {
        min_mag_x10: 50,
        radius_km: 100,
        open_secs: 3600,
        since_ms: 1_000_000,
        max_age_secs: 604_800,
    }
}

fn quake(env: &Env, id: &str, time_ms: u64, mag_x10: u32) -> Quake {
    Quake {
        quake_id: String::from_str(env, id),
        time_ms,
        lat_e6: 14_000_000,
        lon_e6: 121_000_000,
        depth_m: 10_000,
        mag_x10,
    }
}

fn s(env: &Env, v: &str) -> String {
    String::from_str(env, v)
}

/// Line 1 with three payers (weights 4000/3500/2500, caps 1000 USD each, allowance and balance
/// 100 USDC), home set, not unlocked.
fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let admin = Address::generate(&env);
    let usdc_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let reg = MockRegistryClient::new(&env, &env.register(MockRegistry, ()));
    let fx = MockFxClient::new(&env, &env.register(MockFx, ()));
    let settlement = Address::generate(&env);
    let id = env.register(
        Line,
        (
            &admin,
            &usdc_id,
            &reg.address,
            &fx.address,
            &settlement,
            vk(&env),
        ),
    );
    let line = LineClient::new(&env, &id);
    let (owner, mom) = (Address::generate(&env), Address::generate(&env));
    let payers = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    let mint = StellarAssetClient::new(&env, &usdc_id);
    let lid = line.create_line(&owner, &mom, &rule(), &(1000 * USDC));
    for (p, w) in payers.iter().zip([4000, 3500, 2500]) {
        mint.mint(p, &(100 * USDC));
        let cap = Cap {
            currency: symbol_short!("USD"),
            amount: 1000 * USDC,
        };
        line.join(&lid, p, &w, &cap, &(100 * USDC), &1000);
    }
    line.set_home(&lid, &BytesN::from_array(&env, &[7; 32]));
    let usdc = TokenClient::new(&env, &usdc_id);
    T {
        env,
        line,
        usdc,
        reg,
        fx,
        owner,
        mom,
        settlement,
        payers,
        id: lid,
    }
}

fn unlocked() -> T {
    let t = setup();
    t.reg.put(&quake(&t.env, "q1", NOW * 1000 - 60_000, 60));
    t.line.unlock(&t.id, &s(&t.env, "q1"), &proof(&t.env));
    t
}

fn shares(t: &T, amount: i128) -> [i128; 3] {
    let v = t.line.preview(&t.id, &amount);
    [
        v.get(0).unwrap().amount,
        v.get(1).unwrap().amount,
        v.get(2).unwrap().amount,
    ]
}

#[test]
fn ac04_create_join_allowance() {
    let t = setup();
    let v = t.line.line(&t.id);
    assert_eq!(
        (v.owner, v.recipient.clone(), v.used, v.open_until),
        (t.owner.clone(), t.mom.clone(), 0, 0)
    );
    assert_eq!(v.created_ms, NOW * 1000);
    assert_eq!(v.payers.len(), 3);
    assert!(v.home.is_some());
    for p in &t.payers {
        assert_eq!(t.usdc.allowance(p, &t.line.address), 100 * USDC);
    }
    // a second join replaces weight, cap and allowance in place
    let cap = Cap {
        currency: symbol_short!("USD"),
        amount: 5 * USDC,
    };
    t.line
        .join(&t.id, &t.payers[1], &1000, &cap, &(7 * USDC), &1000);
    let v = t.line.line(&t.id);
    assert_eq!(v.payers.len(), 3);
    assert_eq!(v.payers.get(1).unwrap().weight_bps, 1000);
    assert_eq!(t.usdc.allowance(&t.payers[1], &t.line.address), 7 * USDC);
    assert_eq!(t.line.try_line(&99).unwrap_err().unwrap(), Error::NotFound);
}

#[test]
fn join_unknown_currency() {
    let t = setup();
    let cap = Cap {
        currency: symbol_short!("XYZ"),
        amount: USDC,
    };
    let r = t.line.try_join(&t.id, &t.payers[0], &1, &cap, &USDC, &1000);
    assert_eq!(r.unwrap_err().unwrap(), Error::UnknownCurrency);
}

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
fn spend_closed_then_open_then_closed() {
    let t = setup();
    let r = t.line.try_spend(&t.id, &USDC, &s(&t.env, "o1"));
    assert_eq!(r.unwrap_err().unwrap(), Error::LineClosed);
    let t = unlocked();
    t.line.spend(&t.id, &USDC, &s(&t.env, "o1"));
    t.env.ledger().set_timestamp(NOW + 3600);
    let r = t.line.try_spend(&t.id, &USDC, &s(&t.env, "o2"));
    assert_eq!(r.unwrap_err().unwrap(), Error::LineClosed);
}

#[test]
fn spend_three_transfers_and_ledger() {
    let t = unlocked();
    let id = t.line.spend(&t.id, &(100 * USDC), &s(&t.env, "o1"));
    assert_eq!(id, 1);
    let sp = t.line.spend_of(&id);
    assert_eq!(sp.status, SpendStatus::Pending);
    assert_eq!(t.usdc.balance(&t.settlement), 100 * USDC);
    let paid: std::vec::Vec<i128> = t
        .payers
        .iter()
        .map(|p| 100 * USDC - t.usdc.balance(p))
        .collect();
    assert_eq!(paid, [400 * USDC / 10, 350 * USDC / 10, 250 * USDC / 10]);
    assert_eq!(t.line.line(&t.id).used, 100 * USDC);
    let led = t.line.ledger(&t.id);
    assert_eq!(led.iter().map(|e| e.delta).sum::<i128>(), 0);
    assert_eq!(led.get(0).unwrap().drawn, 400 * USDC / 10);
    // allowance consumed
    assert_eq!(t.usdc.allowance(&t.payers[0], &t.line.address), 60 * USDC);
}

#[test]
fn ac09_shortfall_covered_by_others() {
    let t = unlocked();
    // payer 2 has only 10 USDC of balance
    t.usdc.transfer(&t.payers[1], &t.settlement, &(90 * USDC));
    assert_eq!(
        shares(&t, 100 * USDC),
        [553_846_154, 10 * USDC, 346_153_846]
    );
    let id = t.line.spend(&t.id, &(100 * USDC), &s(&t.env, "o1"));
    let led = t.line.ledger(&t.id);
    assert_eq!(
        [
            led.get(0).unwrap().delta,
            led.get(1).unwrap().delta,
            led.get(2).unwrap().delta
        ],
        [
            553_846_154 - 400_000_000,
            100_000_000 - 350_000_000,
            346_153_846 - 250_000_000
        ]
    );
    assert_eq!(led.iter().map(|e| e.delta).sum::<i128>(), 0);
    assert_eq!(t.line.spend_of(&id).shares.len(), 3);
    // total room below the amount
    let r = t.line.try_spend(&t.id, &(300 * USDC), &s(&t.env, "o2"));
    assert_eq!(r.unwrap_err().unwrap(), Error::InsufficientLine);
    assert_eq!(t.line.line(&t.id).used, 100 * USDC);
}

#[test]
fn ac10_settle_paid_and_refund() {
    let t = unlocked();
    let before: std::vec::Vec<i128> = t.payers.iter().map(|p| t.usdc.balance(p)).collect();
    let paid = t.line.spend(&t.id, &(50 * USDC), &s(&t.env, "o1"));
    let failed = t.line.spend(&t.id, &(30 * USDC), &s(&t.env, "o2"));
    t.line.settle(&paid, &true);
    assert_eq!(t.line.spend_of(&paid).status, SpendStatus::Paid);
    t.line.settle(&failed, &false);
    assert_eq!(t.line.spend_of(&failed).status, SpendStatus::Refunded);
    assert_eq!(t.line.line(&t.id).used, 50 * USDC);
    assert_eq!(t.usdc.balance(&t.settlement), 50 * USDC);
    let led = t.line.ledger(&t.id);
    assert_eq!(led.iter().map(|e| e.drawn).sum::<i128>(), 50 * USDC);
    assert_eq!(led.iter().map(|e| e.delta).sum::<i128>(), 0);
    for (p, b) in t.payers.iter().zip(&before) {
        assert!(t.usdc.balance(p) < *b);
    }
    // the refund does not restore the allowance (line.md §3)
    assert_eq!(
        t.usdc.allowance(&t.payers[0], &t.line.address),
        100 * USDC - 20 * USDC - 12 * USDC
    );
    for sid in [paid, failed] {
        let r = t.line.try_settle(&sid, &false);
        assert_eq!(r.unwrap_err().unwrap(), Error::AlreadySettled);
    }
    assert_eq!(
        t.line.try_settle(&99, &true).unwrap_err().unwrap(),
        Error::NotFound
    );
}

#[test]
fn repeated_order_ref_refused() {
    let t = unlocked();
    t.line.spend(&t.id, &USDC, &s(&t.env, "o1"));
    assert!(t.line.try_spend(&t.id, &USDC, &s(&t.env, "o1")).is_err());
    // a refunded order stays refused: the server pays only the first spend per order
    t.line.settle(&1, &false);
    assert!(t.line.try_spend(&t.id, &USDC, &s(&t.env, "o1")).is_err());
    assert_eq!(t.line.line(&t.id).used, 0);
    t.line.spend(&t.id, &USDC, &s(&t.env, "o2"));
}

#[test]
fn limit_enforced() {
    let t = unlocked();
    let r = t.line.try_spend(&t.id, &(1001 * USDC), &s(&t.env, "o1"));
    assert_eq!(r.unwrap_err().unwrap(), Error::OverLimit);
}

#[test]
fn ac11_caps_through_reflector() {
    let t = unlocked();
    let eur = Cap {
        currency: symbol_short!("EUR"),
        amount: 100 * USDC,
    };
    let put = |ts: u64| {
        t.fx.put(
            &symbol_short!("EUR"),
            &PriceData {
                price: 108_500_000_000_000,
                timestamp: ts,
            },
        )
    };
    put(NOW - 10);
    t.line
        .join(&t.id, &t.payers[0], &4000, &eur, &(100 * USDC), &1000);
    // 100 EUR at 1.085 = 108.5 USDC, above the 100 USDC balance: room is the balance
    assert_eq!(shares(&t, 100 * USDC)[0], 400_000_000);
    // a tight cap: 10 EUR = 10.85 USDC
    let eur10 = Cap {
        currency: symbol_short!("EUR"),
        amount: 10 * USDC,
    };
    t.line
        .join(&t.id, &t.payers[0], &4000, &eur10, &(100 * USDC), &1000);
    let sh = shares(&t, 100 * USDC);
    assert_eq!(sh[0], 108_500_000);
    assert_eq!(sh.iter().sum::<i128>(), 100 * USDC);
    // stale by one second beyond 900
    put(NOW - 901);
    let r = t.line.try_preview(&t.id, &(100 * USDC));
    assert_eq!(r.unwrap_err().unwrap(), Error::StaleRate);
    put(NOW - 900);
    t.line.preview(&t.id, &(100 * USDC));
    // a timestamp in the future is fresh
    put(NOW + 50);
    t.line.preview(&t.id, &(100 * USDC));
    // the cap bounds the net total drawn in the line
    t.line.spend(&t.id, &(100 * USDC), &s(&t.env, "o1"));
    // payer 0 has drawn its whole 10.85 USDC cap; balances still cover 10 USDC, so only the cap
    // keeps the first share at zero
    assert_eq!(shares(&t, 10 * USDC)[0], 0);
    let r = t.line.try_preview(&t.id, &(290 * USDC));
    assert_eq!(r.unwrap_err().unwrap(), Error::InsufficientLine);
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

#[test]
fn spend_emits_spent_event() {
    let t = unlocked();
    t.line.spend(&t.id, &USDC, &s(&t.env, "o1"));
    let all = t.env.events().all();
    // `spent` after three SAC transfer events; the server filters on [spent, *]
    assert_eq!(all.events().len(), 4);
    let spent = Spent {
        line_id: t.id,
        spend_id: 1,
        shares: t.line.spend_of(&1).shares,
        order_ref: s(&t.env, "o1"),
    };
    assert_eq!(
        all.events().last().unwrap(),
        &spent.to_xdr(&t.env, &t.line.address)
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
