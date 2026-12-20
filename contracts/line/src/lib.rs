#![no_std]
//! Payout line contract (docs/architecture/contracts/line.md).
//! Currently runs in quorum-only unlock mode (ADR-0005): `unlock` accepts a `Proof` argument
//! without verifying it on-chain until Groth16 zone verification is enabled.
mod events;
mod spend;
mod store;
mod types;

use events::*;
use soroban_sdk::{contract, contractimpl, token, Address, BytesN, Env, String, Symbol, Vec, U256};
use spend::{book, plan};
use store::*;
pub use types::*;
pub use zone_check::{Proof, VerificationKey};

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
        s.extend_ttl(TTL, TTL_EXTEND_TO);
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
        store.extend_ttl(&Key::Spend(spend_id), TTL, TTL_EXTEND_TO);
        store.set(&Key::Order(order_ref.clone()), &spend_id);
        store.extend_ttl(&Key::Order(order_ref.clone()), TTL, TTL_EXTEND_TO);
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
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL, TTL_EXTEND_TO);
        env.storage().instance().extend_ttl(TTL, TTL_EXTEND_TO);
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
