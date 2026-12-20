use super::*;

fn board() -> Board {
    Board {
        round: [1; 16], recorder: RECORDER, keys: [Pubkey::new_unique(), Pubkey::new_unique()],
        funded: 90, starts: 100, ended: 0, slot: 0, prices: [0; 31],
        players: [Position { balance: OPEN, equity: OPEN, ..Position::default() }; 2],
        count: 0, outcome: 0, reason: 0, sealed: true, risk: [Exposure::default(); 2],
    }
}

fn mark(b: &mut Board, tick: u8, price: u64) {
    let t = b.starts + i64::from(tick);
    b.apply_mark(tick, u64::from(tick) + 1, price, t, t).unwrap();
}

#[test]
fn missing_price_refunds_only_after_deadline_and_never_overwrites_a_winner() {
    let mut b = board();
    mark(&mut b, 0, 99_000_000_000);
    let deadline = b.starts + 1 + MARK_TIMEOUT;
    assert!(b.expire(deadline).is_err());
    b.expire(deadline + 1).unwrap();
    assert_eq!((b.outcome, b.reason), (VOID, 3));
    assert!(b.expire(deadline + 2).is_err());
    let mut decided = board();
    decided.end(1, 2, 102);
    assert!(decided.expire(200).is_err());
    assert_eq!(decided.outcome, 1);
}

#[test]
fn setup_is_outside_the_btc_scoring_clock() {
    let mut b = board();
    b.starts = 100 + SETUP_SECONDS;
    assert_eq!(b.starts, 130);
    let btc = 91_000_000_000;
    assert!(b.apply_mark(0, 1, btc, 129, 129).is_err());
    assert!(b.queue(b.keys[0], 0, 0, 1, Some((OPEN, 5)), 129).is_err());
    b.queue(b.keys[0], 0, 0, 33, Some((OPEN, 5)), 129).unwrap();
    mark(&mut b, 0, btc);
    for tick in 1..30 { mark(&mut b, tick, btc); }
    assert_eq!(b.outcome, 0);
    mark(&mut b, 30, btc + 91_000_000);
    assert_eq!(b.ended, 160);
    assert_eq!(b.players[0].equity, OPEN + 5_000_000);
    assert_eq!(b.outcome, 1);
}

#[test]
fn sides_are_private_orders_locked_before_zero_and_filled_together() {
    let mut b = board();
    let [a, other] = b.keys;
    let terms = Some((100_000_000, 5));
    assert!(b.queue(a, 0, 0, 33, terms, 94).is_err());
    assert!(b.queue(a, 0, 0, 33, None, 95).is_err());
    assert!(b.queue(a, 0, 0, 33, Some((OPEN + 1, 5)), 95).is_err());
    assert!(b.queue(a, 1, 0, 33, terms, 95).is_err());
    b.queue(a, 0, 0, 33, terms, 95).unwrap();
    assert!(b.queue(a, 0, 0, 34, terms, 96).is_err());
    assert!(b.queue(a, 0, 1, 34, terms, 96).is_err());
    b.queue(other, 0, 0, 34, Some((OPEN, 3)), 99).unwrap();
    assert_eq!(b.players[0].side, 0);
    assert_eq!(b.players[1].entries, 0);
    assert!(b.apply_mark(0, 1, 99, 99, 100).is_err());
    mark(&mut b, 0, 100);
    for p in &b.players {
        assert_eq!((p.entry, p.equity, p.entries, p.sequence, p.pending), (100, OPEN, 1, 1, 0));
    }
    assert_eq!((b.players[0].side, b.players[1].side), (1, 2));
    mark(&mut b, 1, 101);
    assert_eq!(b.players[0].equity, OPEN + 5_000_000);
    assert_eq!(b.players[1].equity, OPEN - 30_000_000);
    assert!(b.queue(a, 2, 1, 19, None, 101).is_err());
    mark(&mut b, 2, 102);
    assert_eq!(b.players[0].side, 1);
}

#[test]
fn an_absent_side_stays_flat_and_missed_marks_are_never_invented() {
    let mut b = board();
    let terms = Some((OPEN, 2));
    b.queue(b.keys[0], 0, 0, 34, terms, 98).unwrap();
    assert!(b.queue(b.keys[1], 0, 0, 33, terms, 100).is_err());
    mark(&mut b, 2, 103);
    assert_eq!(b.prices[0], 0);
    assert_eq!(b.players[0].entry, 103);
    assert_eq!(b.players[1].side, 0);
    assert!(b.queue(b.keys[1], 3, 0, 17, terms, 102).is_err());
    mark(&mut b, 3, 104);
    assert_eq!(b.players[1].entry, 0);
}

#[test]
fn locked_side_rejects_legacy_orders_close_reverse_and_replay() {
    let mut b = board();
    let key = b.keys[0];
    let terms = Some((OPEN, 2));
    b.queue(key, 0, 0, 33, terms, 99).unwrap();
    for action in [1, 2, 3, 4, 17, 18, 19, 20, 33, 34] {
        assert!(b.queue(key, 0, 0, action, terms, 99).is_err());
    }
    mark(&mut b, 0, 100);
    for action in [1, 2, 3, 4, 17, 18, 19, 20, 33, 34] {
        let order = if matches!(action, 3 | 4 | 19 | 20) { None } else { terms };
        assert!(b.queue(key, 0, 0, action, order, 100).is_err());
        assert!(b.queue(key, 0, 1, action, order, 100).is_err());
        assert!(b.queue(key, 1, 1, action, order, 100).is_err());
    }
    mark(&mut b, 1, 101);
    let p = b.players[0];
    assert_eq!((p.side, p.entry, p.entries, p.sequence), (1, 100, 1, 1));
    assert_eq!(p.equity, OPEN + 20_000_000);
}

#[test]
fn fresh_mark_recovers_after_a_gap_without_synthetic_fills() {
    let mut b = board();
    assert_eq!(Board::INIT_SPACE + 8, 480);
    b.queue(b.keys[0], 0, 0, 33, Some((100_000_000, 5)), 99).unwrap();
    mark(&mut b, 0, 100);
    mark(&mut b, 1, 101);
    assert_eq!(b.players[0].side, 1);
    assert!(b.apply_mark(4, 2, 100, 104, 104).is_err());
    assert!(b.apply_mark(4, 5, 100, 102, 104).is_err());
    mark(&mut b, 4, 105);
    assert_eq!(b.players[0].entry, 100);
    assert_eq!(b.players[0].equity, OPEN + 25_000_000);
    assert_eq!(b.prices[3], 0);
    assert!(b.apply_mark(13, 14, 105, 113, 113).is_err());
    assert!(b.apply_mark(6, 7, 105, 106, 115).is_err());
}

#[test]
fn compare_signed_pnl_at_close() {
    for (a, b, close, outcome) in [
        (1, 2, 101, 1), (2, 1, 101, 2), (1, 1, 99, 1), (1, 1, 101, 2),
        (1, 1, 100, 3), (0, 0, 103, 3), (0, 1, 99, 1), (1, 0, 101, 1),
    ] {
        let mut game = board();
        for (i, action) in [a,b].into_iter().enumerate() {
            if action != 0 {
                game.queue(game.keys[i], 0, 0, 32 + action, Some((100_000_000, i as u8 + 1)), 99).unwrap();
            }
        }
        for tick in 0..30 { mark(&mut game, tick, 100); }
        mark(&mut game, 30, close);
        assert_eq!(game.outcome, outcome);
        assert!(game.players.iter().all(|p| p.side == 0 && p.pending == 0));
        assert!(game.queue(game.keys[0], 0, 0, 5, None, 130).is_err());
    }
}

#[test]
fn isolated_liquidation_preserves_uncommitted_cash_and_rejects_bad_terms() {
    let mut b = board();
    for terms in [(0,1), (OPEN+1,1), (1,0), (1,51)] {
        assert!(b.queue(b.keys[0], 0, 0, 33, Some(terms), 99).is_err());
    }
    b.queue(b.keys[0], 0, 0, 33, Some((100_000_000, 50)), 99).unwrap();
    mark(&mut b, 0, 100);
    mark(&mut b, 1, 100);
    mark(&mut b, 2, 90);
    assert_eq!(b.players[0].balance, OPEN - 100_000_000);
    assert_eq!(b.players[0].side, 0);
    assert!(b.queue(b.keys[0], 2, 0, 1, None, 102).is_err());
    assert!(b.queue(b.keys[0], 2, 1, 2, None, 102).is_err());
    assert!(b.queue(b.keys[0], 0, 0, 34, Some((OPEN, 2)), 102).is_err());
    mark(&mut b, 3, 150);
    assert_eq!(b.players[0].side, 0);
    assert_eq!(b.players[0].equity, OPEN - 100_000_000);
    b.queue(b.keys[1], 0, 0, 5, None, 105).unwrap();
    assert_eq!(b.outcome, 1);
}
