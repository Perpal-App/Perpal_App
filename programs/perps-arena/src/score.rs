use super::*;
use ephemeral_rollups_sdk::{
    access_control::instructions::CloseEphemeralPermissionCpi,
    ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder},
};

pub const BOARD: &[u8] = b"round-v2";
pub const OPEN: u64 = 1_000_000_000;
pub const VOID: u8 = 4;
pub const START_LIMIT: i64 = 30;
pub const PROOF_LIMIT: i64 = 180;

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Default, Clone, Copy)]
pub struct Position {
    pub balance: u64,
    pub equity: u64,
    pub entry: u64,
    pub side: u8,
    pub entries: u8,
    pub sequence: u8,
    pub pending: u8,
}

impl Position {
    fn mark(&mut self, price: u64, final_tick: bool) -> Result<()> {
        if self.side != 0 {
            let sign: i128 = if self.side == 1 { 1 } else { -1 };
            let pnl = sign * i128::from(self.balance) * 50
                * (i128::from(price) - i128::from(self.entry)) / i128::from(self.entry);
            self.equity = (i128::from(self.balance) + pnl).max(0)
                .try_into().map_err(|_| ArenaError::Conflict)?;
        }
        if self.pending == 0 && self.equity != 0 && !final_tick { return Ok(()); }
        let next = match self.pending {
            1 | 2 => self.pending,
            4 => 3 - self.side,
            _ => 0,
        };
        self.balance = self.equity;
        self.pending = 0;
        self.side = if self.balance == 0 || final_tick { 0 } else { next };
        self.entry = if self.side > 0 { price } else { 0 };
        if self.side > 0 { self.entries += 1; }
        Ok(())
    }

    fn flatten(&mut self) {
        self.balance = self.equity;
        self.entry = 0;
        self.side = 0;
        self.pending = 0;
    }
}

#[account]
#[derive(InitSpace)]
pub struct Board {
    pub round: [u8; 16],
    pub recorder: Pubkey,
    pub keys: [Pubkey; 2],
    pub funded: i64,
    pub starts: i64,
    pub ended: i64,
    pub slot: u64,
    pub prices: [u64; 31],
    pub players: [Position; 2],
    pub count: u8,
    pub outcome: u8, // open, host, guest, tie, void
    pub reason: u8, // open, time, surrender, shared failure
    pub sealed: bool,
}

impl Board {
    fn end(&mut self, outcome: u8, reason: u8, now: i64) {
        for player in &mut self.players { player.flatten(); }
        self.ended = now;
        self.outcome = outcome;
        self.reason = reason;
    }

    pub fn step(&mut self, tick: u8, slot: u64, price: u64, observed: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(self.starts > 0 && self.outcome == 0 && self.count == tick && tick <= 30, ArenaError::Conflict);
        let due = self.starts + i64::from(tick);
        require!(now >= due && now <= due + 4 && slot > self.slot &&
            observed >= due - 3 && observed <= due + 1 && observed <= now + 1 &&
            (1..=1_000_000_000_000).contains(&price), ArenaError::Stale);
        self.slot = slot;
        self.prices[tick as usize] = price;
        self.count += 1;
        for player in &mut self.players { player.mark(price, tick == 30)?; }
        if tick == 30 {
            let a = self.players[0].equity;
            let b = self.players[1].equity;
            self.end(if a > b { 1 } else if b > a { 2 } else { 3 }, 1, now);
        }
        Ok(())
    }

    pub fn act(&mut self, signer: Pubkey, tick: u8, seq: u8, action: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(self.starts > 0 && self.outcome == 0 && now < self.starts + 30, ArenaError::Stale);
        let index = self.keys.iter().position(|key| *key == signer).ok_or(ArenaError::Conflict)?;
        if action == 5 {
            self.end(2 - index as u8, 2, now);
            return Ok(());
        }
        let position = &mut self.players[index];
        require!(self.count > 0 && self.count <= 29 && tick == self.count - 1 &&
            now >= self.starts && now < self.starts + i64::from(self.count) + 1 &&
            position.pending == 0 && seq == position.sequence && position.equity > 0, ArenaError::Stale);
        require!(match action {
            1 | 2 => position.side == 0 && position.entries < 3,
            3 => position.side != 0,
            4 => position.side != 0 && position.entries < 3,
            _ => false,
        }, ArenaError::Conflict);
        position.sequence += 1;
        position.pending = action;
        Ok(())
    }

    pub fn check_private(&self, permission: &AccountInfo, key: Pubkey) -> Result<()> {
        let data = permission.try_borrow_data()?;
        let acl = EphemeralPermission::from_bytes(&data)?;
        require!(self.sealed && acl.private && acl.permissioned_account == key, ArenaError::PermissionRequired);
        Ok(())
    }
}

pub fn open(ctx: Context<PrivateBoard>) -> Result<()> {
    let board = &mut ctx.accounts.board;
    let now = Clock::get()?.unix_timestamp;
    require!(!board.sealed && board.outcome == 0, ArenaError::Conflict);
    let seeds: &[&[u8]] = &[BOARD, &board.round, &[ctx.bumps.board]];
    CreateEphemeralPermissionCpi {
        payer: board.to_account_info(),
        permissioned_account: board.to_account_info(),
        permission: ctx.accounts.permission.to_account_info(),
        vault: ctx.accounts.vault.to_account_info(),
        magic_program: ctx.accounts.magic_program.to_account_info(),
        permission_program: ctx.accounts.permission_program.to_account_info(),
        args: EphemeralMembersArgs {
            is_private: true,
            members: vec![Member {
                flags: TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG,
                pubkey: board.recorder,
            }],
        },
    }.invoke_signed(&[seeds])?;
    board.sealed = true;
    if now > board.funded + START_LIMIT { board.end(VOID, 3, now); }
    else { board.starts = now + 3; }
    Ok(())
}

pub fn finish(ctx: Context<PrivateBoard>) -> Result<()> {
    let board = &mut ctx.accounts.board;
    let now = Clock::get()?.unix_timestamp;
    board.check_private(&ctx.accounts.permission, board.key())?;
    if board.outcome == 0 {
        require!(now > board.starts + i64::from(board.count) + 4, ArenaError::Stale);
        board.end(VOID, 3, now);
    }
    let seeds: &[&[u8]] = &[BOARD, &board.round, &[ctx.bumps.board]];
    CloseEphemeralPermissionCpi {
        payer: board.to_account_info(), authority: board.to_account_info(), authority_is_signer: false,
        permissioned_account: board.to_account_info(),
        permission: ctx.accounts.permission.to_account_info(),
        vault: ctx.accounts.vault.to_account_info(),
        magic_program: ctx.accounts.magic_program.to_account_info(),
        permission_program: ctx.accounts.permission_program.to_account_info(),
    }.invoke_signed(&[seeds])?;
    board.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        board.to_account_info(), ctx.accounts.magic_context.to_account_info(),
        ctx.accounts.magic_program.to_account_info(),
    ).magic_fee_vault(ctx.accounts.fees.to_account_info())
        .commit_and_undelegate(&[board.to_account_info()])
        .build_and_invoke_signed(&[seeds])?;
    Ok(())
}

#[derive(Accounts)]
pub struct PrivateBoard<'info> {
    pub recorder: Signer<'info>,
    #[account(mut, has_one = recorder, seeds = [BOARD, &board.round], bump)]
    pub board: Account<'info, Board>,
    /// CHECK: Pinned access control PDA.
    #[account(mut, seeds = [b"permission:", board.key().as_ref()], bump, seeds::program = PERMISSIONS)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: ER rent vault.
    #[account(mut, address = VAULT)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: ER program.
    #[account(address = MAGIC)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: Access control program.
    #[account(address = PERMISSIONS)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: Magic context.
    #[account(mut, address = pubkey!("MagicContext1111111111111111111111111111111"))]
    pub magic_context: UncheckedAccount<'info>,
    /// CHECK: Derived for the pinned TEE validator.
    #[account(mut, seeds = [b"magic-fee-vault", TEE.as_ref()], bump, seeds::program = ephemeral_rollups_sdk::id())]
    pub fees: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Step<'info> {
    pub recorder: Signer<'info>,
    #[account(mut, has_one = recorder, seeds = [BOARD, &board.round], bump)]
    pub board: Account<'info, Board>,
    /// CHECK: ACL existence and private bit are verified before any gameplay.
    #[account(owner = PERMISSIONS, seeds = [b"permission:", board.key().as_ref()], bump, seeds::program = PERMISSIONS)]
    pub permission: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Input<'info> {
    pub recorder: Signer<'info>,
    pub player: Signer<'info>,
    #[account(mut, has_one = recorder, seeds = [BOARD, &board.round], bump)]
    pub board: Account<'info, Board>,
    /// CHECK: ACL existence and private bit are verified before any gameplay.
    #[account(owner = PERMISSIONS, seeds = [b"permission:", board.key().as_ref()], bump, seeds::program = PERMISSIONS)]
    pub permission: UncheckedAccount<'info>,
}
