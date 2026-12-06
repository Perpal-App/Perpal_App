import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { readSwapSubmissionAccounts, readTokenAccountRent } from '@/integrations/solana/stablecoinSwapBalances';

import { phoenixCollateralMint } from './phoenixCollateralInstructions';
import type { PhoenixRpc } from './phoenixTransactions';

type DepositIntent = {
  readonly apiOrigin: string;
  readonly amountBaseUnits: bigint;
  readonly mint: string;
  readonly owner: string;
};

/** The order preview simulates the actual deposit and order together. */
export async function readPhoenixDepositTerms(input: DepositIntent & PhoenixRpc) {
  if (input.amountBaseUnits <= 0n ||
      input.amountBaseUnits > 0xffff_ffff_ffff_ffffn) {
    throw new Error('Enter a valid USDC deposit amount.');
  }
  const canonicalMint = await phoenixCollateralMint(input.apiOrigin);
  const { from, to } = await readPhoenixWalletCollateral(input, canonicalMint);
  return {
    rentLamports: to.exists ? 0n : await readTokenAccountRent(input),
    tokenBalanceBaseUnits: from.amountBaseUnits,
  };
}

export function readPhoenixWalletCollateral(input: PhoenixRpc & { readonly owner: string; readonly mint: string },
  canonicalMint: string) {
  const program = TOKEN_PROGRAM_ID.toBase58();
  return readSwapSubmissionAccounts({
    ...input, from: { mint: input.mint, program }, to: { mint: canonicalMint, program },
  });
}
