use super::*;

fn key(n: u8) -> Pubkey {
    (0..=255).map(|j| {
        let mut data = [n; 32];
        data[31] = j;
        Pubkey::new_from_array(data)
    }).find(Pubkey::is_on_curve).unwrap()
}

fn cmd(book: &Lobby, n: u8, op: u8) -> RoomChange {
    RoomChange {
        revision: book.revision, request: [book.revision as u8 + 1; 32],
        deadline: 110, op, player: Contestant {
            actor: [n; 16], wallet: key(n), session: key(n+100),
        },
        id: [n; 16], code: *b"AB234567", mask: 3, amount: 1_500_000, previous: 0,
    }
}

#[test]
fn wire_layout_and_capacity_are_bounded() {
    let mut b = Lobby::default();
    for n in 1..=33 {
        let mut create = cmd(&b, n, 1);
        create.code[0] = CODE[(n as usize - 1) % CODE.len()];
        create.code[1] = CODE[(n as usize - 1) / CODE.len()];
        let mut bytes = Vec::new();
        create.serialize(&mut bytes).unwrap();
        assert_eq!(bytes.len() + 8, 178);
        b.apply(create, 100).unwrap();
    }
    assert_eq!(b.result, FULL);
    assert_eq!(b.rooms.len(), 32);
    let mut data = Vec::new();
    b.try_serialize(&mut data).unwrap();
    assert_eq!(data.len(), 6790);
    assert_eq!(data[98], 32);
    assert_eq!(&data[102..118], &[1;16]);
    b.apply(cmd(&b, 1, 4), 100).unwrap();
    assert_eq!(b.rooms.len(), 31);
}

#[test]
fn oldest_compatible_room_and_exactly_once_pairing() {
    let mut b = Lobby::default();
    assert_eq!(Lobby::INIT_SPACE + 8, 6790);
    b.apply(cmd(&b, 1, 0), 100).unwrap();
    let mut two = cmd(&b, 2, 0);
    two.mask = 4;
    b.apply(two, 100).unwrap();
    let mut three = cmd(&b, 3, 0);
    three.mask = 7;
    b.apply(three.clone(), 100).unwrap();
    b.apply(three, 100).unwrap();
    assert_eq!((b.revision, b.selected, b.rooms.len()), (3, [1;16], 2));
    assert_eq!(b.rooms[0].amount, 1_000_000);
    assert_eq!(b.rooms[0].guest.actor, [3;16]);
    let mut alias = cmd(&b, 4, 1);
    alias.player.wallet = key(103);
    b.apply(alias, 100).unwrap();
    assert_eq!(b.result, BUSY);
}

#[test]
fn private_room_stake_and_membership() {
    let mut b = Lobby::default();
    let mut low = cmd(&b, 1, 1);
    low.amount = 999_999;
    b.apply(low, 100).unwrap();
    assert_eq!(b.result, CHANGED);
    b.apply(cmd(&b, 1, 1), 100).unwrap();
    b.apply(cmd(&b, 2, 2), 100).unwrap();
    assert_eq!(b.rooms[0].amount, 1_500_000);
    let mut change = cmd(&b, 2, 5);
    change.id = [1; 16];
    change.amount = 4_000_000;
    b.apply(change.clone(), 100).unwrap();
    assert_eq!(b.result, CHANGED);
    change.previous = 1_500_000;
    change.revision = b.revision;
    change.request = [11; 32];
    b.apply(change, 100).unwrap();
    assert_eq!(b.rooms[0].amount, 4_000_000);
    let mut leave = cmd(&b, 3, 4);
    leave.id = [1; 16];
    b.apply(leave, 100).unwrap();
    assert_eq!(b.result, EXPIRED);
    assert_eq!(b.rooms.len(), 1);
    b.apply(cmd(&b, 1, 4), 100).unwrap();
    assert!(b.rooms.is_empty());
}

#[test]
fn rematch_rotates_the_id_and_keeps_the_same_pair_and_stake() {
    let mut b = Lobby::default();
    b.apply(cmd(&b, 1, 1), 100).unwrap();
    b.apply(cmd(&b, 2, 2), 100).unwrap();
    let mut replay = cmd(&b, 1, 6);
    replay.previous = 1_500_000;
    b.apply(replay, 100).unwrap();
    assert_eq!(b.selected, [3;16]);
    assert_eq!(b.rooms[0].id, [3;16]);
    assert_eq!(b.rooms[0].guest.actor, [2;16]);
    b.apply(cmd(&b, 1, 4), 100).unwrap();
    assert_eq!(b.result, EXPIRED);
}

#[test]
fn stale_request_or_expired_host_cannot_match() {
    let mut b = Lobby::default();
    let mut second = cmd(&b, 2, 0);
    second.request = [2; 32];
    b.apply(cmd(&b, 1, 0), 100).unwrap();
    assert!(b.apply(second.clone(), 100).is_err());
    second.revision = 1;
    assert!(b.apply(second.clone(), 120).is_err());
    second.deadline = 130;
    b.apply(second, 120).unwrap();
    assert_eq!(b.rooms.len(), 1);
    assert_eq!(b.rooms[0].host.actor, [2; 16]);
    assert!(!b.rooms[0].paired());
}
