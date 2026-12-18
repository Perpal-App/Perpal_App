use anchor_lang::{prelude::*, system_program::{transfer, Transfer}};
use ephemeral_rollups_sdk::{
    access_control::{
        instructions::CreateEphemeralPermissionCpi,
        structs::{EphemeralMembersArgs, EphemeralPermission, Member, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG},
    },
    anchor::{delegate, ephemeral},
    cpi::DelegateConfig,
};

include!(concat!(env!("OUT_DIR"), "/network.rs"));

mod score;
mod escrow;
use score::*;
use escrow::*;

const SESSION: &[u8] = b"arena-v1";
const PERMISSIONS: Pubkey = pubkey!("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
const MAGIC: Pubkey = pubkey!("Magic11111111111111111111111111111111111111");
const VAULT: Pubkey = pubkey!("MagicVau1t999999999999999999999999999999999");

#[ephemeral]
#[program]
pub mod perps_arena {
    use super::*;

    pub fn lock_stakes(ctx: Context<Fund>, round: [u8; 16], amount: u64, expires: i64, keys: [Pubkey; 2]) -> Result<()> {
        escrow::fund(ctx, round, amount, expires, keys)
    }

    pub fn delegate_game(ctx: Context<DelegateBoard>) -> Result<()> {
        escrow::delegate_board(ctx)
    }

    pub fn open_round(ctx: Context<PrivateBoard>) -> Result<()> {
        score::open(ctx)
    }

    pub fn tick(ctx: Context<Step>, tick: u8, slot: u64, price: u64, observed: i64) -> Result<()> {
        let board = &mut ctx.accounts.board;
        board.check_private(&ctx.accounts.permission, board.key())?;
        board.step(tick, slot, price, observed)
    }

    pub fn play(ctx: Context<Input>, tick: u8, sequence: u8, action: u8) -> Result<()> {
        let board = &mut ctx.accounts.board;
        board.check_private(&ctx.accounts.permission, board.key())?;
        board.act(ctx.accounts.player.key(), tick, sequence, action, None)
    }

    pub fn place(ctx: Context<Input>, tick: u8, sequence: u8, action: u8, margin: u64, leverage: u8) -> Result<()> {
        let board = &mut ctx.accounts.board;
        board.check_private(&ctx.accounts.permission, board.key())?;
        require!(matches!(action, 1 | 2 | 17 | 18 | 33 | 34), ArenaError::Conflict);
        board.act(ctx.accounts.player.key(), tick, sequence, action, Some((margin, leverage)))
    }

    pub fn commit_round(ctx: Context<PrivateBoard>) -> Result<()> {
        score::finish(ctx)
    }

    pub fn payout(ctx: Context<Settle>) -> Result<()> {
        escrow::settle(ctx)
    }

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        ctx.accounts.session.recorder = ctx.accounts.recorder.key();
        transfer(
            CpiContext::new(ctx.accounts.system_program.key(), Transfer {
                from: ctx.accounts.payer.to_account_info(),
                to: ctx.accounts.session.to_account_info(),
            }),
            ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(1) as u32),
        )
    }

    pub fn delegate(ctx: Context<DelegateSession>) -> Result<()> {
        ctx.accounts.delegate_session(
            &ctx.accounts.payer,
            &[SESSION, ctx.accounts.recorder.key().as_ref()],
            DelegateConfig { validator: Some(TEE), ..Default::default() },
        )?;
        Ok(())
    }

    pub fn make_private(ctx: Context<MakePrivate>) -> Result<()> {
        let session = &mut ctx.accounts.session;
        require!(!session.private, ArenaError::AlreadyPrivate);
        let signers: &[&[u8]] = &[SESSION, session.recorder.as_ref(), &[ctx.bumps.session]];
        CreateEphemeralPermissionCpi {
            payer: session.to_account_info(),
            permissioned_account: session.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members: vec![Member {
                    flags: TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG,
                    pubkey: session.recorder,
                }],
            },
        }.invoke_signed(&[signers])?;
        session.private = true;
        Ok(())
    }

    // Private paper-game journal. No token authority, withdrawals or order placement.
    // The signed relay supplies commitments to the server-scored positions and marks.
    pub fn record(ctx: Context<Record>, sequence: u64, digest: [u8; 32]) -> Result<()> {
        let session = &mut ctx.accounts.session;
        let data = ctx.accounts.permission.try_borrow_data()?;
        let acl = EphemeralPermission::from_bytes(&data)?;
        require!(session.private && acl.private && acl.permissioned_account == session.key(),
            ArenaError::PermissionRequired);
        require!(sequence > 0 && digest != [0; 32], ArenaError::Conflict);
        if sequence == session.sequence {
            require!(session.digest == digest, ArenaError::Conflict);
            return Ok(());
        }
        require!(session.sequence.checked_add(1) == Some(sequence), ArenaError::Conflict);
        session.sequence = sequence;
        session.digest = digest;
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Session {
    pub recorder: Pubkey,
    pub private: bool,
    pub sequence: u64,
    pub digest: [u8; 32],
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub recorder: Signer<'info>,
    #[account(init, payer = payer, space = 8 + Session::INIT_SPACE,
        seeds = [SESSION, recorder.key().as_ref()], bump)]
    pub session: Account<'info, Session>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateSession<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub recorder: Signer<'info>,
    /// CHECK: Constrained to the initialized PDA for this signer. The delegation program checks ownership.
    #[account(mut, del, seeds = [SESSION, recorder.key().as_ref()], bump)]
    pub session: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct MakePrivate<'info> {
    pub recorder: Signer<'info>,
    #[account(mut, has_one = recorder, seeds = [SESSION, recorder.key().as_ref()], bump)]
    pub session: Account<'info, Session>,
    /// CHECK: The permission CPI checks the PDA against this session.
    #[account(mut, seeds = [b"permission:", session.key().as_ref()], bump, seeds::program = PERMISSIONS)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: Protocol vault pinned below.
    #[account(mut, address = VAULT)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: Protocol program pinned below.
    #[account(address = MAGIC)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: Access control program pinned below.
    #[account(address = PERMISSIONS)]
    pub permission_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Record<'info> {
    pub recorder: Signer<'info>,
    #[account(mut, has_one = recorder, seeds = [SESSION, recorder.key().as_ref()], bump)]
    pub session: Account<'info, Session>,
    /// CHECK: A base-layer commit does not include the ephemeral permission. Never accept a base write.
    #[account(owner = PERMISSIONS, seeds = [b"permission:", session.key().as_ref()], bump, seeds::program = PERMISSIONS)]
    pub permission: UncheckedAccount<'info>,
}

#[error_code]
pub enum ArenaError {
    AlreadyPrivate,
    PermissionRequired,
    Conflict,
    Stale,
}
