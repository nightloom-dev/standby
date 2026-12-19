#![no_std]
//! Share split of `line.md` §5: pure, deterministic, no storage and no calls.

/// One payer's result. `pinned`: pays the whole room.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Split {
    pub amount: i128,
    pub fair: i128,
    pub pinned: bool,
}

/// `Σ room < amount` (`line` maps it to `Error::InsufficientLine`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InsufficientLine;

/// Weight split of `x`: `fair` = over all payers into `.fair`, else over the unpinned into
/// `.amount`. The remainder goes one stroop each to the first payers in join order.
fn weight_split(x: i128, weights: &[u32], out: &mut [Split], fair: bool) {
    let in_set = |s: &Split| fair || !s.pinned;
    let w: i128 = (0..out.len())
        .filter(|&i| in_set(&out[i]))
        .map(|i| weights[i] as i128)
        .sum();
    let put = |s: &mut Split, v: i128| if fair { s.fair = v } else { s.amount = v };
    let mut rest = x;
    for (s, w_i) in out.iter_mut().zip(weights) {
        if in_set(s) {
            let base = x * *w_i as i128 / w;
            put(s, base);
            rest -= base;
        }
    }
    for s in out.iter_mut().filter(|s| in_set(s)) {
        if rest == 0 {
            break;
        }
        let v = if fair { s.fair } else { s.amount };
        put(s, v + 1);
        rest -= 1;
    }
}

/// Splits `amount` (> 0) by `weights` (each ≥ 1) within `rooms` (each ≥ 0), writing one
/// [`Split`] per payer into `out`. All three slices have the same length.
pub fn split(
    amount: i128,
    weights: &[u32],
    rooms: &[i128],
    out: &mut [Split],
) -> Result<(), InsufficientLine> {
    assert!(amount > 0 && weights.len() == rooms.len() && rooms.len() == out.len());
    assert!(weights.iter().all(|w| *w >= 1) && rooms.iter().all(|r| *r >= 0));
    if rooms.iter().fold(0i128, |a, r| a.saturating_add(*r)) < amount {
        return Err(InsufficientLine);
    }
    out.fill(Split::default());
    weight_split(amount, weights, out, true);
    loop {
        // left > 0 and some payer is unpinned: pinned rooms sum below `amount` (Σ room ≥ amount).
        let left = amount
            - (0..out.len())
                .filter(|&i| out[i].pinned)
                .map(|i| rooms[i])
                .sum::<i128>();
        weight_split(left, weights, out, false);
        let mut again = false;
        for (s, room) in out.iter_mut().zip(rooms) {
            if !s.pinned && s.amount > *room {
                s.pinned = true;
                again = true;
            }
        }
        if !again {
            break;
        }
    }
    for (s, room) in out.iter_mut().zip(rooms) {
        if s.pinned {
            s.amount = *room;
        }
    }
    Ok(())
}

#[cfg(test)]
mod test {
    use super::*;

    const USDC: i128 = 10_000_000;

    fn run(amount: i128, weights: &[u32], rooms: &[i128]) -> Result<[Split; 3], InsufficientLine> {
        let mut out = [Split::default(); 3];
        split(amount, weights, rooms, &mut out).map(|_| out)
    }

    fn amounts(o: &[Split]) -> [i128; 3] {
        [o[0].amount, o[1].amount, o[2].amount]
    }

    #[test]
    fn line_md_example() {
        let o = run(
            100 * USDC,
            &[4000, 3500, 2500],
            &[100 * USDC, 10 * USDC, 100 * USDC],
        )
        .unwrap();
        assert_eq!(amounts(&o), [553_846_154, 100_000_000, 346_153_846]);
        assert_eq!(
            [o[0].fair, o[1].fair, o[2].fair],
            [400_000_000, 350_000_000, 250_000_000]
        );
        let delta = [
            o[0].amount - o[0].fair,
            o[1].amount - o[1].fair,
            o[2].amount - o[2].fair,
        ];
        assert_eq!(delta, [153_846_154, -250_000_000, 96_153_846]);
        assert_eq!(delta.iter().sum::<i128>(), 0);
    }

    #[test]
    fn fair_when_all_rooms_suffice() {
        let o = run(100 * USDC, &[4000, 3500, 2500], &[100 * USDC; 3]).unwrap();
        assert!(o.iter().all(|s| s.amount == s.fair && !s.pinned));
    }

    #[test]
    fn not_coverable_is_insufficient() {
        assert_eq!(
            run(100 * USDC, &[1, 1, 1], &[40 * USDC, 30 * USDC, 29 * USDC]),
            Err(InsufficientLine)
        );
    }

    #[test]
    fn exactly_coverable_takes_every_room() {
        let o = run(
            100 * USDC,
            &[5000, 3000, 2000],
            &[10 * USDC, 60 * USDC, 30 * USDC],
        )
        .unwrap();
        assert_eq!(amounts(&o), [10 * USDC, 60 * USDC, 30 * USDC]);
    }

    #[test]
    fn cascading_pins() {
        // payer 1 pinned first, then payer 2 once the shortfall moves to it
        let o = run(100, &[1, 1, 1], &[10, 20, 1000]).unwrap();
        assert_eq!(amounts(&o), [10, 20, 70]);
    }

    #[test]
    fn rounding_sum_and_room() {
        for amount in [1, 2, 7, 99, 1_000_001, 123_456_789] {
            for rooms in [
                [amount; 3],
                [amount / 5, amount, amount],
                [amount / 3 + 1, amount / 3 + 1, amount / 3 + 1],
                [0, amount, 0],
            ] {
                if let Ok(o) = run(amount, &[3333, 3333, 3334], &rooms) {
                    assert_eq!(o.iter().map(|s| s.amount).sum::<i128>(), amount);
                    assert_eq!(o.iter().map(|s| s.fair).sum::<i128>(), amount);
                    assert!(o
                        .iter()
                        .zip(rooms)
                        .all(|(s, r)| 0 <= s.amount && s.amount <= r));
                }
            }
        }
    }

    #[test]
    fn dust_goes_to_first_payers() {
        let o = run(10, &[1, 1, 1], &[10; 3]).unwrap();
        assert_eq!(amounts(&o), [4, 3, 3]);
    }

    #[test]
    fn one_payer_pays_all() {
        let mut out = [Split::default()];
        split(77, &[10_000], &[100], &mut out).unwrap();
        assert_eq!(out[0].amount, 77);
    }
}
