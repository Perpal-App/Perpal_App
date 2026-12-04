import { USDC_MINT_ADDRESS, type Authority } from '@ellipsis-labs/rise';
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
  const source = getAssociatedTokenAddressSync(new PublicKey(input.mint), new PublicKey(input.owner));
  const deposit = phoenixInstruction(result.named.depositFunds);
  if (!deposit.keys.some(({ pubkey }) => pubkey.toBase58() === keys.globalVault) ||
      !deposit.keys.some(({ pubkey }) => pubkey.toBase58() === keys.canonicalMint) ||
      !instructions.some((instruction) => instruction.keys.some(({ pubkey }) => pubkey.equals(source)))) {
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
  const withdraw = phoenixInstruction(result.named.withdrawFunds);
  const destination = getAssociatedTokenAddressSync(new PublicKey(input.mint), new PublicKey(input.owner));
  if (!withdraw.keys.some(({ pubkey }) => pubkey.toBase58() === keys.globalVault) ||
      !withdraw.keys.some(({ pubkey }) => pubkey.toBase58() === keys.canonicalMint) ||
      !instructions.some((instruction) => instruction.keys.some(({ pubkey }) => pubkey.equals(destination)))) {
    throw new Error('The Phoenix withdrawal has unexpected token accounts.');
  }
  return instructions;
}
