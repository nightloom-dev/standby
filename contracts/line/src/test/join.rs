use super::*;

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
