use crate::store::*;
use crate::types::*;
use share_split::{split, Split};
use soroban_sdk::{token, Env, Vec};

/// Steps 1–4 of `spend` (line.md §3): the shares, nothing moves.
pub(crate) fn plan(env: &Env, c: &Config, l: &LineRec, amount: i128) -> Result<Vec<Share>, Error> {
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
pub(crate) fn book(l: &mut LineRec, shares: &Vec<Share>, amount: i128, sign: i128) {
    l.used += sign * amount;
    for s in shares.iter() {
        let i = l.payers.iter().position(|p| p.payer == s.payer).unwrap() as u32;
        let mut p = l.payers.get(i).unwrap();
        p.drawn += sign * s.amount;
        p.delta += sign * (s.amount - s.fair);
        l.payers.set(i, p);
    }
}
