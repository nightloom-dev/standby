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

mod join;
mod spend;
mod unlock;

mod ttl;
