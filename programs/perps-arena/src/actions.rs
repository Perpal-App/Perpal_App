use super::*;
use anchor_lang::Discriminator;
use ephemeral_rollups_sdk::{
    anchor::action, ephem::CallHandler, ActionArgs, ShortAccountMeta,
};

const ESCROW_INDEX: u8 = 255;

fn meta(pubkey: Pubkey, is_writable: bool) -> ShortAccountMeta {
    ShortAccountMeta { pubkey, is_writable }
}

fn token_account(wallet: Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[wallet.as_ref(), spl_token_interface::ID.as_ref(), USDC.as_ref()], &escrow::ATA
    ).0
}

// The PER never has token authority. Wallet addresses select the base accounts
// to load. PayoutAccounts.has_one and the original ATAs authenticate both owners.
pub fn after_return<'info>(
    board: Pubkey, round: &[u8; 16], recorder: AccountInfo<'info>, owners: [Pubkey; 2],
) -> CallHandler<'info> {
    let [host, guest] = owners;
    let stake = Pubkey::find_program_address(&[escrow::LOCK, round], &crate::ID).0;
    let pot = Pubkey::find_program_address(&[escrow::POT, round], &crate::ID).0;
    CallHandler {
        args: ActionArgs::new(crate::instruction::PayoutAction::DISCRIMINATOR.to_vec())
            .with_escrow_index(ESCROW_INDEX),
        compute_units: 150_000,
        escrow_authority: recorder,
        destination_program: crate::ID,
        accounts: vec![
            meta(host, true), meta(guest, true), meta(stake, true), meta(board, true),
            meta(pot, true), meta(USDC, false), meta(token_account(host), true),
            meta(token_account(guest), true), meta(spl_token_interface::ID, false),
        ],
    }
}

// The delegation program appends source, authority and its signing escrow to
// the user accounts. A normal wallet must never be able to fake this callback.
#[action]
#[derive(Accounts)]
pub struct ActionPayout<'info> {
    pub payout: PayoutAccounts<'info>,
    /// CHECK: Only an action scheduled by this program.
    #[account(address = crate::ID)]
    pub source_program: UncheckedAccount<'info>,
    /// CHECK: The recorder signs the intent, never a player's wallet.
    #[account(address = RECORDER)]
    pub escrow_auth: UncheckedAccount<'info>,
    #[account(seeds = [b"balance", RECORDER.as_ref(), &[ESCROW_INDEX]], bump,
        seeds::program = ephemeral_rollups_sdk::id())]
    pub escrow: Signer<'info>,
}
