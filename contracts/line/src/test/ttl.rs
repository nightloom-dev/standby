use super::*;
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

fn ttls(t: &T) -> [u32; 2] {
    t.env.as_contract(&t.line.address, || {
        [
            t.env.storage().persistent().get_ttl(&Key::Line(t.id)),
            t.env.storage().instance().get_ttl(),
        ]
    })
}

/// standby-02l: a call one ledger after a write must not extend anything, or the execution pays a
/// TTL fee the simulation (at the previous ledger) never priced.
#[test]
fn write_next_ledger_changes_no_ttl() {
    let t = unlocked();
    let [entry, inst] = ttls(&t);
    assert!(entry >= TTL && inst >= TTL);
    t.env.ledger().with_mut(|l| l.sequence_number += 1);
    let cap = Cap {
        currency: symbol_short!("USD"),
        amount: 5 * USDC,
    };
    t.line
        .join(&t.id, &t.payers[0], &1000, &cap, &(7 * USDC), &1000);
    let after = ttls(&t);
    assert_eq!(after, [entry - 1, inst - 1]);
}
