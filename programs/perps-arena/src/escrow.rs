use super::*;
use anchor_lang::solana_program::{
    program::{invoke, invoke_signed}, program_pack::Pack,
};
use spl_token_interface::{instruction as token, state::Account as Token};

pub(crate) const LOCK: &[u8] = b"stake-v2";
pub(crate) const POT: &[u8] = b"pot-v2";
pub(crate) const ATA: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const MAX_ADVANCE: u64 = 15_000_000;
const SIGNATURE_FEE: u64 = 5_000;
const ROLLUP_RESERVE: u64 = 250_000;

#[account]
#[derive(InitSpace)]
pub struct Stake {
    pub round: [u8; 16],
    pub host: Pubkey,
    pub guest: Pubkey,
    pub amount: u64,
    pub funded: i64,
    pub gross: u64,
    pub delegated: bool,
}

fn validate_wallet(account: &AccountInfo, owner: Pubkey) -> Result<()> {
    let expected = Pubkey::find_program_address(
        &[owner.as_ref(), spl_token_interface::ID.as_ref(), USDC.as_ref()], &ATA,
    ).0;
    require_keys_eq!(expected, account.key());
    require_keys_eq!(*account.owner, spl_token_interface::ID);
    let data = Token::unpack(&account.try_borrow_data()?)?;
    require!(data.mint == USDC && data.owner == owner && !data.is_frozen(), ArenaError::Conflict);
    Ok(())
}

fn send<'a>(
    from: AccountInfo<'a>, mint: AccountInfo<'a>, to: AccountInfo<'a>,
    owner: AccountInfo<'a>, amount: u64, seeds: &[&[&[u8]]],
) -> Result<()> {
    let ix = token::transfer_checked(
        &spl_token_interface::ID, from.key, mint.key, to.key, owner.key, &[], amount, 6,
    )?;
    invoke_signed(&ix, &[from, mint, to, owner], seeds)?;
    Ok(())
}

pub fn fund(
    ctx: Context<Fund>, round: [u8; 16], amount: u64, expires: i64, keys: [Pubkey; 2],
) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    require!(expires > now && expires <= now + 75, ArenaError::Stale);
    require!(amount >= 1_000_000 && amount <= u64::MAX / 2, ArenaError::Conflict);
    require!(a.host.key() != a.guest.key() && keys[0] != keys[1], ArenaError::Conflict);
    for k in keys {
        require!(k.is_on_curve() && k != RECORDER && k != a.host.key() && k != a.guest.key(), ArenaError::Conflict);
    }
    validate_wallet(&a.host_usdc, a.host.key())?;
    validate_wallet(&a.guest_usdc, a.guest.key())?;
    let stake = &mut a.stake;
    stake.round = round;
    stake.host = a.host.key();
    stake.guest = a.guest.key();
    stake.amount = amount;
    stake.funded = now;
    let rent = Rent::get()?;
    stake.gross = a.host.lamports() + SIGNATURE_FEE * 2
        + rent.minimum_balance(8 + Stake::INIT_SPACE)
        + rent.minimum_balance(8 + Board::INIT_SPACE) + rent.minimum_balance(Token::LEN);
    let b = &mut a.board;
    b.round = round;
    b.recorder = RECORDER;
    b.keys = keys;
    b.funded = now;
    for position in &mut b.players {
        position.balance = OPEN;
        position.equity = OPEN;
    }
    transfer(CpiContext::new(a.system_program.key(), Transfer {
        from: a.host.to_account_info(), to: b.to_account_info(),
    }), ROLLUP_RESERVE)?;
    let init = token::initialize_account3(
        &spl_token_interface::ID, &a.pot.key(), &USDC, &stake.key(),
    )?;
    invoke(&init, &[a.pot.to_account_info(), a.mint.to_account_info()])?;
    for (owner, source) in [(&a.host, &a.host_usdc), (&a.guest, &a.guest_usdc)] {
        send(source.to_account_info(), a.mint.to_account_info(), a.pot.to_account_info(),
            owner.to_account_info(), amount, &[])?;
    }
    Ok(())
}

pub fn delegate_board(ctx: Context<DelegateBoard>) -> Result<()> {
    let a = ctx.accounts;
    require!(!a.stake.delegated, ArenaError::Conflict);
    a.delegate_board(&a.host, &[BOARD, &a.stake.round], DelegateConfig {
        validator: Some(TEE), ..Default::default()
    })?;
    let cost = a.stake.gross.checked_sub(a.host.lamports()).ok_or(ArenaError::Conflict)?;
    require!(cost <= MAX_ADVANCE, ArenaError::Conflict);
    a.stake.gross = cost;
    a.stake.delegated = true;
    transfer(CpiContext::new(a.system_program.key(), Transfer {
        from: a.guest.to_account_info(), to: a.host.to_account_info(),
    }), cost / 2)
}

pub fn settle(ctx: Context<Settle>) -> Result<()> {
    let a = ctx.accounts;
    distribute(&a.payout, ctx.bumps.payout.stake, Some(&a.payer))
}

// Both routes consume the same stake PDA. Only the standalone fallback pays
// a signature reimbursement. A Magic Action creates no accounts and needs no rent.
pub fn distribute<'info>(a: &PayoutAccounts<'info>, bump: u8, payer: Option<&Signer<'info>>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let stake = &a.stake;
    let mut outcome = VOID;
    let mut ended = 0;
    let mut scores = [OPEN, OPEN];
    let returned = a.board.owner == &crate::ID;
    if returned {
        // Preserve settlement of earlier boards whose signed result predates per-player sizing.
        let data = a.board.try_borrow_data()?;
        let board = if data.len() == 460 {
            let mut legacy = data.to_vec();
            legacy.resize(8 + Board::INIT_SPACE, 0);
            Board::try_deserialize(&mut legacy.as_slice())?
        } else {
            Board::try_deserialize(&mut &data[..])?
        };
        drop(data);
        require!(board.round == stake.round && board.funded == stake.funded, ArenaError::Conflict);
        if board.outcome != 0 {
            require!(stake.delegated && board.sealed && board.recorder == RECORDER, ArenaError::Conflict);
            outcome = board.outcome;
            ended = board.ended;
            scores = [board.players[0].equity, board.players[1].equity];
        }
    } else {
        require_keys_eq!(*a.board.owner, ephemeral_rollups_sdk::id());
    }
    // A committed outcome always takes precedence over the proof timeout.
    if ended == 0 {
        // Only the existing delayed recovery path can refund an unreturned board.
        require!(payer.is_some() && now >= stake.funded + PROOF_LIMIT, ArenaError::Stale);
    } else if payer.is_some_and(|p| p.key() != RECORDER) {
        require!(now >= ended + 15, ArenaError::Stale);
    }
    validate_wallet(&a.host_usdc, stake.host)?;
    validate_wallet(&a.guest_usdc, stake.guest)?;
    let total = stake.amount * 2;
    let balance = Token::unpack(&a.pot.try_borrow_data()?)?.amount;
    require!(balance >= total, ArenaError::Conflict);
    let host_due = match outcome { 1 => total, 2 => 0, _ => stake.amount };
    let signer = &[LOCK, stake.round.as_ref(), &[bump]];
    // A third-party dust transfer cannot strand the matched stake or prevent closure.
    for (dest, qty) in [(&a.host_usdc, balance - (total - host_due)), (&a.guest_usdc, total - host_due)] {
        if qty > 0 {
            send(a.pot.to_account_info(), a.mint.to_account_info(), dest.to_account_info(),
                stake.to_account_info(), qty, &[signer])?;
        }
    }
    let close = token::close_account(&spl_token_interface::ID, &a.pot.key(), &stake.key(), &stake.key(), &[])?;
    invoke_signed(&close, &[a.pot.to_account_info(), stake.to_account_info(), stake.to_account_info()], &[signer])?;
    if returned {
        let board = a.board.to_account_info();
        let lamports = board.lamports();
        board.sub_lamports(lamports)?;
        stake.add_lamports(lamports)?;
        board.assign(&anchor_lang::system_program::ID);
        board.resize(0)?;
    }
    let fee = if payer.is_some() { SIGNATURE_FEE } else { 0 };
    let available = stake.get_lamports().checked_sub(fee).ok_or(ArenaError::Conflict)?;
    stake.sub_lamports(fee + available / 2)?;
    if let Some(payer) = payer { payer.add_lamports(fee)?; }
    a.guest.add_lamports(available / 2)?;
    // Anchor closes the stake PDA to the host. Closing it consumes this match's sole payout right.
    emit!(Paid { round: stake.round, outcome, host_due, guest_due: total - host_due,
        scores, returned: available, gross: stake.gross });
    Ok(())
}

#[event]
pub struct Paid {
    pub round: [u8; 16],
    pub outcome: u8,
    pub host_due: u64,
    pub guest_due: u64,
    pub scores: [u64; 2],
    pub returned: u64,
    pub gross: u64,
}

#[derive(Accounts)]
#[instruction(round: [u8; 16])]
pub struct Fund<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(mut)]
    pub guest: Signer<'info>,
    #[account(init, payer = host, space = 8 + Stake::INIT_SPACE, seeds = [LOCK, &round], bump)]
    pub stake: Account<'info, Stake>,
    #[account(init, payer = host, space = 8 + Board::INIT_SPACE, seeds = [BOARD, &round], bump)]
    pub board: Box<Account<'info, Board>>,
    /// CHECK: Created as a token account for the program escrow and fixed USDC mint.
    #[account(init, payer = host, space = 165, owner = spl_token_interface::ID, seeds = [POT, &round], bump)]
    pub pot: UncheckedAccount<'info>,
    /// CHECK: Fixed token mint.
    #[account(address = USDC, owner = spl_token_interface::ID)]
    pub mint: UncheckedAccount<'info>,
    /// CHECK: Original canonical ATA verified before either deposit.
    #[account(mut)]
    pub host_usdc: UncheckedAccount<'info>,
    /// CHECK: Original canonical ATA verified before either deposit.
    #[account(mut)]
    pub guest_usdc: UncheckedAccount<'info>,
    /// CHECK: Fixed SPL token program.
    #[account(address = spl_token_interface::ID)]
    pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateBoard<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(mut)]
    pub guest: Signer<'info>,
    #[account(mut, has_one = host, has_one = guest, seeds = [LOCK, &stake.round], bump)]
    pub stake: Account<'info, Stake>,
    /// CHECK: Initialized in the funding instruction. The stake stays on the base layer.
    #[account(mut, del, seeds = [BOARD, &stake.round], bump)]
    pub board: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub payout: PayoutAccounts<'info>,
}

#[derive(Accounts)]
pub struct PayoutAccounts<'info> {
    /// CHECK: Bound by the original escrow.
    #[account(mut)]
    pub host: UncheckedAccount<'info>,
    /// CHECK: Bound by the original escrow.
    #[account(mut)]
    pub guest: UncheckedAccount<'info>,
    #[account(mut, close = host, has_one = host, has_one = guest, seeds = [LOCK, &stake.round], bump)]
    pub stake: Account<'info, Stake>,
    /// CHECK: Checked against the delegation program or returned game account.
    #[account(mut, seeds = [BOARD, &stake.round], bump)]
    pub board: UncheckedAccount<'info>,
    /// CHECK: Fixed match vault.
    #[account(mut, seeds = [POT, &stake.round], bump, owner = spl_token_interface::ID)]
    pub pot: UncheckedAccount<'info>,
    /// CHECK: Fixed mint.
    #[account(address = USDC)]
    pub mint: UncheckedAccount<'info>,
    /// CHECK: Bound to the original host.
    #[account(mut)]
    pub host_usdc: UncheckedAccount<'info>,
    /// CHECK: Bound to the original guest.
    #[account(mut)]
    pub guest_usdc: UncheckedAccount<'info>,
    /// CHECK: Fixed token program.
    #[account(address = spl_token_interface::ID)]
    pub token_program: UncheckedAccount<'info>,
}
