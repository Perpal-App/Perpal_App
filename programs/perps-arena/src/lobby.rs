use super::*;

pub const LOBBY: &[u8] = b"arena-lobby-v1";
const CAPACITY: usize = 32;
const STAKES: [u64; 4] = [1_000_000, 2_000_000, 5_000_000, 10_000_000];
const EMPTY: [u8; 16] = [0; 16];
const CODE: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BUSY: u8 = 1;
const EXPIRED: u8 = 2;
const UNAVAILABLE: u8 = 3;
const CHANGED: u8 = 4;
const FULL: u8 = 5;

#[cfg(test)]
#[path = "lobby_tests.rs"]
mod tests;

// The gateway authenticates the actor. The lobby has no token authority.
// Participant keys can only enter an escrow with both wallets' signatures.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Copy, Clone, Default, PartialEq, Eq)]
pub struct Contestant {
    pub actor: [u8; 16],
    pub wallet: Pubkey,
    pub session: Pubkey,
}

impl Contestant {
    fn overlaps(&self, other: &Self) -> bool {
        self.actor == other.actor || self.wallet == other.wallet || self.session == other.session ||
            self.wallet == other.session || self.session == other.wallet
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone)]
pub struct Room {
    pub id: [u8; 16],
    pub host: Contestant,
    pub guest: Contestant,
    pub code: [u8; 8],
    pub mask: u8,
    pub amount: u64,
    pub host_until: i64,
    pub guest_until: i64,
}

impl Room {
    fn paired(&self) -> bool { self.guest.actor != EMPTY }
    fn active(&self, now: i64) -> bool {
        self.host_until > now && (!self.paired() || self.guest_until > now)
    }
    fn attach(&mut self, guest: Contestant, amount: u64, now: i64) {
        self.guest = guest;
        self.mask = 0;
        self.amount = amount;
        self.host_until = now + 120;
        self.guest_until = now + 120;
    }
}

// One writable PDA serializes overlaps between all four stake pools. Keeping
// invites in the same private book prevents joining two games with one key.
#[account]
#[derive(InitSpace, Default)]
pub struct Lobby {
    pub recorder: Pubkey,
    pub sealed: bool,
    pub revision: u64,
    pub last: [u8; 32],
    pub result: u8,
    pub selected: [u8; 16],
    #[max_len(32)]
    pub rooms: Vec<Room>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RoomChange {
    pub revision: u64,
    pub request: [u8; 32],
    pub deadline: i64,
    pub op: u8,
    pub player: Contestant,
    pub id: [u8; 16],
    pub code: [u8; 8],
    pub mask: u8,
    pub amount: u64,
    pub previous: u64,
}

impl Lobby {
    pub fn apply(&mut self, cmd: RoomChange, now: i64) -> Result<()> {
        require!(cmd.request != [0; 32] && cmd.id != EMPTY, ArenaError::Conflict);
        if cmd.request == self.last { return Ok(()); }
        require!(cmd.revision == self.revision && cmd.deadline >= now &&
            cmd.deadline <= now + 20, ArenaError::Stale);
        let p = cmd.player;
        require!(p.actor != EMPTY && p.wallet != p.session && p.wallet != RECORDER &&
            p.session != RECORDER && p.wallet.is_on_curve() && p.session.is_on_curve(),
            ArenaError::Conflict);
        self.rooms.retain(|r| r.active(now));
        self.revision = self.revision.checked_add(1).ok_or(ArenaError::Conflict)?;
        self.last = cmd.request;
        self.selected = cmd.id;
        // Business rejections consume the command too. A lost response can
        // always be resolved by the same request digest and revision.
        self.result = self.change(&cmd, now);
        Ok(())
    }

    fn change(&mut self, c: &RoomChange, now: i64) -> u8 {
        let valid_amount = (1_000_000..=u64::MAX / 2).contains(&c.amount);
        let valid_code = c.code.iter().all(|b| CODE.contains(b));
        let player = c.player;
        if c.op >= 3 {
            let Some(i) = self.rooms.iter().position(|r| r.id == c.id) else { return EXPIRED };
            let mut next_id = EMPTY;
            if c.op == 6 {
                next_id.copy_from_slice(&c.request[..16]);
                if next_id == EMPTY || self.rooms.iter().any(|room| room.id == next_id) {
                    return CHANGED;
                }
            }
            let r = &mut self.rooms[i];
            if r.host != player && r.guest != player { return EXPIRED; }
            match c.op {
                3 => {
                    if r.paired() {
                        if r.host == player { r.host_until = now + 120; }
                        else { r.guest_until = now + 120; }
                    } else if r.mask != 0 { r.host_until = now + 20; }
                }
                4 => { self.rooms.remove(i); }
                5 if r.paired() && r.code != [0; 8] && valid_amount &&
                    r.amount == c.previous && r.amount != c.amount => {
                    r.amount = c.amount;
                    if r.host == player { r.host_until = now + 120; }
                    else { r.guest_until = now + 120; }
                }
                // Only an existing pair can renew together. New escrow still
                // requires fresh approval from both owners for this new id.
                6 if r.paired() && r.amount == c.previous => {
                    r.id = next_id;
                    self.selected = next_id;
                    r.host_until = now + 120;
                    r.guest_until = now + 120;
                }
                _ => return CHANGED,
            }
            return 0;
        }
        if self.rooms.iter().any(|r| r.host.overlaps(&player) ||
            (r.paired() && r.guest.overlaps(&player)) || r.id == c.id) { return BUSY; }
        let (mask, code, amount, ttl) = match c.op {
            0 if (1..=15).contains(&c.mask) => {
                // Vec order is admission order. The lowest shared stake wins
                // within the oldest compatible search.
                if let Some(room) = self.rooms.iter_mut().find(|r| r.mask & c.mask != 0) {
                    let tier = (room.mask & c.mask).trailing_zeros() as usize;
                    self.selected = room.id;
                    room.attach(player, STAKES[tier], now);
                    return 0;
                }
                (c.mask, [0; 8], 0, 20)
            }
            1 if valid_code && valid_amount => {
                if self.rooms.iter().any(|r| r.code == c.code) { return UNAVAILABLE; }
                (0, c.code, c.amount, 300)
            }
            2 if valid_code => {
                let Some(r) = self.rooms.iter_mut().find(|r| r.code == c.code && !r.paired())
                    else { return UNAVAILABLE };
                self.selected = r.id;
                r.attach(player, r.amount, now);
                return 0;
            }
            _ => return CHANGED,
        };
        if self.rooms.len() >= CAPACITY { return FULL; }
        self.rooms.push(Room {
            id: c.id, host: player, guest: Contestant::default(), mask, code,
            amount, host_until: now + ttl, guest_until: 0,
        });
        0
    }
}

pub fn initialize_lobby(ctx: Context<InitLobby>) -> Result<()> {
    ctx.accounts.lobby.recorder = RECORDER;
    transfer(CpiContext::new(ctx.accounts.system_program.key(), Transfer {
        from: ctx.accounts.payer.to_account_info(),
        to: ctx.accounts.lobby.to_account_info(),
    }), ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(1) as u32))
}

pub fn seal(ctx: Context<SealLobby>) -> Result<()> {
    let a = ctx.accounts;
    require!(!a.lobby.sealed, ArenaError::AlreadyPrivate);
    let seeds: &[&[u8]] = &[LOBBY, RECORDER.as_ref(), &[ctx.bumps.lobby]];
    CreateEphemeralPermissionCpi {
        payer: a.lobby.to_account_info(),
        permissioned_account: a.lobby.to_account_info(),
        permission: a.permission.to_account_info(),
        vault: a.vault.to_account_info(),
        magic_program: a.magic_program.to_account_info(),
        permission_program: a.permission_program.to_account_info(),
        args: EphemeralMembersArgs {
            is_private: true, members: vec![Member {
                flags: TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG, pubkey: RECORDER,
            }],
        },
    }.invoke_signed(&[seeds])?;
    a.lobby.sealed = true;
    Ok(())
}

#[derive(Accounts)]
pub struct InitLobby<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(address = RECORDER)]
    pub recorder: Signer<'info>,
    #[account(init, payer = payer, space = 8 + Lobby::INIT_SPACE,
        seeds = [LOBBY, RECORDER.as_ref()], bump)]
    pub lobby: Account<'info, Lobby>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateLobby<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(address = RECORDER)]
    pub recorder: Signer<'info>,
    /// CHECK: Fixed lobby PDA. Only the configured recorder can delegate it.
    #[account(mut, del, seeds = [LOBBY, RECORDER.as_ref()], bump)]
    pub lobby: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SealLobby<'info> {
    #[account(address = RECORDER)]
    pub recorder: Signer<'info>,
    #[account(mut, has_one = recorder, seeds = [LOBBY, RECORDER.as_ref()], bump)]
    pub lobby: Account<'info, Lobby>,
    /// CHECK: ACL for this lobby.
    #[account(mut, seeds = [b"permission:", lobby.key().as_ref()], bump, seeds::program = PERMISSIONS)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: Pinned protocol vault.
    #[account(mut, address = VAULT)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: Pinned protocol program.
    #[account(address = MAGIC)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: Pinned ACL program.
    #[account(address = PERMISSIONS)]
    pub permission_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Matchmake<'info> {
    #[account(address = RECORDER)]
    pub recorder: Signer<'info>,
    #[account(mut, has_one = recorder, seeds = [LOBBY, RECORDER.as_ref()], bump)]
    pub lobby: Account<'info, Lobby>,
    /// CHECK: Must be a live private permission on this exact PDA.
    #[account(owner = PERMISSIONS, seeds = [b"permission:", lobby.key().as_ref()], bump, seeds::program = PERMISSIONS)]
    pub permission: UncheckedAccount<'info>,
}
