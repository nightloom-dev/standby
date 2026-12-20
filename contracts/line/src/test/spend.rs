use super::*;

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
