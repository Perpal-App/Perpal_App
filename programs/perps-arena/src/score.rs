use super::*;
use ephemeral_rollups_sdk::{
    access_control::instructions::CloseEphemeralPermissionCpi,
    ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder},
};

pub const BOARD: &[u8] = b"round-v2";
pub const OPEN: u64 = 1_000_000_000;
pub const VOID: u8 = 4;
pub const START_LIMIT: i64 = 30;
const SETUP_SECONDS: i64 = 30;
const SIDE_SECONDS: i64 = 5;
// No live tick precedes zero. Reserve this otherwise invalid boundary for
// a signed entry accepted before the round on an unpriced board.
const FIRST_MARK: u8 = u8::MAX;
pub const PROOF_LIMIT: i64 = 180;
// Missing seconds have no price. Only a new live observation can fill an order.
const MAX_SKIP: u8 = 6;
const MARK_TIMEOUT: i64 = 9;

#[cfg(test)]
#[path = "score_tests.rs"]
mod score_tests;

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Default, Clone, Copy)]
pub struct Exposure {
    pub margin: u64,
    pub leverage: u8,
    pub after: u8,
}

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
    fn mark(&mut self, risk: &mut Exposure, price: u64, tick: u8) -> Result<()> {
        let final_tick = tick == 30;
        let mut liquidated = false;
        if self.side != 0 {
            let sign: i128 = if self.side == 1 { 1 } else { -1 };
            let margin = i128::from(risk.margin);
            let pnl = sign * margin * i128::from(risk.leverage)
                * (i128::from(price) - i128::from(self.entry)) / i128::from(self.entry);
            liquidated = pnl <= -margin;
            self.equity = (i128::from(self.balance) + pnl.max(-margin))
                .min(i128::from(u64::MAX)) as u64;
        }
        if !final_tick && !liquidated && (self.pending == 0 ||
            (risk.after != FIRST_MARK && tick <= risk.after)) { return Ok(()); }
        let next = match self.pending {
            1 | 2 => self.pending,
            4 => 3 - self.side,
            _ => 0,
        };
        self.balance = self.equity;
        self.pending = 0;
        self.side = if self.balance == 0 || final_tick || liquidated { 0 } else { next };
        self.entry = if self.side > 0 { price } else { 0 };
        if self.side > 0 {
            self.entries += 1;
            risk.margin = risk.margin.min(self.balance);
        } else {
            *risk = Exposure::default();
        }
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
    pub risk: [Exposure; 2],
}

impl Board {
    fn end(&mut self, outcome: u8, reason: u8, now: i64) {
        for player in &mut self.players { player.flatten(); }
        self.risk = [Exposure::default(); 2];
        self.ended = now;
        self.outcome = outcome;
        self.reason = reason;
    }

    pub fn step(&mut self, tick: u8, slot: u64, price: u64, observed: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        self.apply_mark(tick, slot, price, observed, now)
    }

    fn apply_mark(&mut self, tick: u8, slot: u64, price: u64, observed: i64, now: i64) -> Result<()> {
        require!(self.starts > 0 && self.outcome == 0 && tick >= self.count &&
            tick <= self.count + MAX_SKIP && tick <= 30, ArenaError::Conflict);
        let due = self.starts + i64::from(tick);
        require!(now >= due && now <= self.starts + i64::from(self.count) + MARK_TIMEOUT &&
            slot > self.slot && observed >= due && observed <= now + 1 &&
            (tick == 30 || observed == due) &&
            (1..=1_000_000_000_000).contains(&price), ArenaError::Stale);
        self.slot = slot;
        self.prices[tick as usize] = price;
        self.count = tick + 1;
        for (player, risk) in self.players.iter_mut().zip(self.risk.iter_mut()) {
            player.mark(risk, price, tick)?;
        }
        if tick == 30 {
            let a = i128::from(self.players[0].equity) - i128::from(OPEN);
            let b = i128::from(self.players[1].equity) - i128::from(OPEN);
            self.end(if a > b { 1 } else if b > a { 2 } else { 3 }, 1, now);
        }
        Ok(())
    }

    pub fn act(&mut self, signer: Pubkey, tick: u8, seq: u8, action: u8, order: Option<(u64,u8)>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        self.queue(signer, tick, seq, action, order, now)
    }

    fn queue(&mut self, signer: Pubkey, tick: u8, seq: u8, action: u8, order: Option<(u64,u8)>, now: i64) -> Result<()> {
        require!(self.starts > 0 && self.outcome == 0 && now < self.starts + 30, ArenaError::Stale);
        let index = self.keys.iter().position(|key| *key == signer).ok_or(ArenaError::Conflict)?;
        if action == 5 {
            self.end(2 - index as u8, 2, now);
            return Ok(());
        }
        let position = &mut self.players[index];
        // Bit 5 binds the signature to opening on the first live price. It
        // cannot be submitted after zero or converted into a normal order.
        if matches!(action, 33 | 34) {
            require!(now >= self.starts - SIDE_SECONDS && now < self.starts &&
                self.count == 0 && tick == 0 && seq == 0 && position.sequence == 0 &&
                position.pending == 0 && position.entries == 0 && position.side == 0, ArenaError::Stale);
            let (margin, leverage) = order.ok_or(ArenaError::Conflict)?;
            require!(margin > 0 && margin <= position.balance && (1..=50).contains(&leverage),
                ArenaError::Conflict);
            self.risk[index] = Exposure { margin, leverage, after: FIRST_MARK };
            position.sequence = 1;
            position.pending = action - 32;
            return Ok(());
        }
        let window = self.starts + i64::from(tick);
        // Bit 4 signs next-mark execution. For these orders the signed tick is the
        // deadline for admission, not an extra mark to skip after admission.
        let next_mark = (17..=20).contains(&action);
        let action = if next_mark { action - 16 } else { action };
        let earliest = window - if next_mark { 1 } else { 2 };
        require!((self.count > 0 || next_mark) && tick >= self.count.saturating_sub(1) && tick < 29 &&
            now >= self.starts && now >= earliest && now <= window &&
            position.pending == 0 && seq == position.sequence && position.equity > 0, ArenaError::Stale);
        require!(match action {
            1 | 2 => position.side == 0 && position.entries < 3,
            3 => position.side != 0,
            4 => position.side != 0 && position.entries < 3,
            _ => false,
        }, ArenaError::Conflict);
        let risk = &mut self.risk[index];
        if action == 1 || action == 2 {
            let (margin, leverage) = order.unwrap_or((position.balance, 50));
            require!(margin > 0 && margin <= position.balance && (1..=50).contains(&leverage),
                ArenaError::Conflict);
            risk.margin = margin;
            risk.leverage = leverage;
        } else {
            require!(order.is_none(), ArenaError::Conflict);
        }
        risk.after = if next_mark { (now - self.starts) as u8 } else { tick };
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
    else { board.starts = now + SETUP_SECONDS; }
    Ok(())
}

pub fn finish(ctx: Context<PrivateBoard>) -> Result<()> {
    let board = &mut ctx.accounts.board;
    let now = Clock::get()?.unix_timestamp;
    board.check_private(&ctx.accounts.permission, board.key())?;
    if board.outcome == 0 {
        require!(now > board.starts + i64::from(board.count) + MARK_TIMEOUT, ArenaError::Stale);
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
