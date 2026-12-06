import { EMBER_PROGRAM_ADDRESS, USDC_MINT_ADDRESS, type Authority } from '@ellipsis-labs/rise';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PublicKey, type TransactionInstruction } from '@solana/web3.js';

import { phoenixInstruction, verifiedPhoenixClient, verifyPhoenixInstructions } from './phoenixTransactions';

type CollateralInput = {
  readonly apiOrigin: string;
  readonly owner: string;
  readonly payer: string;
  readonly mint: string;
  readonly amount: bigint;
};

export async function phoenixCollateralMint(apiOrigin: string): Promise<string> {
  return (await verifiedPhoenixClient(apiOrigin)).keys.canonicalMint;
}

export async function getPhoenixDepositInstructions(
  input: CollateralInput,
): Promise<readonly TransactionInstruction[]> {
  const { client, keys, usdcMint } = await verifiedPhoenixClient(input.apiOrigin);
  if (input.mint !== usdcMint || input.mint !== USDC_MINT_ADDRESS || input.amount <= 0n) {
    throw new Error('The Phoenix deposit does not use mainnet USDC.');
  }

  const result = await client.ixs.buildDepositIxs({
    authority: input.owner as Authority,
    amount: input.amount,
    feePayer: input.payer as Authority,
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
  });
  const instructions = result.instructions.map(phoenixInstruction);
  verifyPhoenixInstructions(instructions, [input.owner, input.payer]);
  const owner = new PublicKey(input.owner);
  const usdc = walletTokenAccount(owner, input.mint);
  const collateral = walletTokenAccount(owner, keys.canonicalMint);
  const [, wrap, deposit] = instructions;
  // Ember verifies the two mints. Phoenix transfers the resulting collateral from its ATA to the vault.
  if (instructions.length !== 3 ||
      deposit?.programId.toBase58() !== client.pda.getProgramAddress() ||
      !matchesEmberAccounts(wrap, owner, usdc, collateral) ||
      !matchesWritableAccount(deposit, 4, collateral.address) ||
      !matchesWritableAccount(deposit, 6, new PublicKey(keys.globalVault))) {
    throw new Error('The Phoenix deposit has unexpected token accounts.');
  }
  return instructions;
}

export async function getPhoenixWithdrawalInstructions(
  input: CollateralInput,
): Promise<readonly TransactionInstruction[]> {
  const { client, keys, usdcMint } = await verifiedPhoenixClient(input.apiOrigin);
  if (input.mint !== usdcMint || input.mint !== USDC_MINT_ADDRESS || input.amount <= 0n) {
    throw new Error('The Phoenix withdrawal does not use mainnet USDC.');
  }
  const result = await client.ixs.buildWithdrawIxs({
    authority: input.owner as Authority,
    amount: input.amount,
    feePayer: input.payer as Authority,
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
  });
  const instructions = result.instructions.map(phoenixInstruction);
  verifyPhoenixInstructions(instructions, [input.owner, input.payer]);
  const owner = new PublicKey(input.owner);
  const usdc = walletTokenAccount(owner, input.mint);
  const collateral = walletTokenAccount(owner, keys.canonicalMint);
  const [, , , withdraw, unwrap] = instructions;
  if (instructions.length !== 5 ||
      withdraw?.programId.toBase58() !== client.pda.getProgramAddress() ||
      !matchesWritableAccount(withdraw, 6, new PublicKey(keys.globalVault)) ||
      !matchesWritableAccount(withdraw, 7, collateral.address) ||
      !matchesEmberAccounts(unwrap, owner, collateral, usdc)) {
    throw new Error('The Phoenix withdrawal has unexpected token accounts.');
  }
  return instructions;
}

function walletTokenAccount(owner: PublicKey, mintAddress: string) {
  const mint = new PublicKey(mintAddress);
  return { mint, address: getAssociatedTokenAddressSync(mint, owner) };
}

function matchesEmberAccounts(
  instruction: TransactionInstruction | undefined,
  owner: PublicKey,
  input: ReturnType<typeof walletTokenAccount>,
  output: ReturnType<typeof walletTokenAccount>,
): boolean {
  return instruction?.programId.toBase58() === EMBER_PROGRAM_ADDRESS &&
    instruction.keys[0]?.isSigner === true && instruction.keys[0].pubkey.equals(owner) &&
    instruction.keys[2]?.pubkey.equals(input.mint) === true &&
    matchesWritableAccount(instruction, 3, output.mint) &&
    matchesWritableAccount(instruction, 4, input.address) &&
    matchesWritableAccount(instruction, 5, output.address);
}

function matchesWritableAccount(
  instruction: TransactionInstruction | undefined,
  index: number,
  expected: PublicKey,
): boolean {
  const account = instruction?.keys[index];
  return account?.isWritable === true && account.pubkey.equals(expected);
}
