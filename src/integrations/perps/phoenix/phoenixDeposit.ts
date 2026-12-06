import { readSwapTokenAccount, readTokenAccountRent } from '@/integrations/solana/stablecoinSwapBalances';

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
  const [token, collateral] = await Promise.all([
    readSwapTokenAccount({ ...input, decimals: 6 }),
    phoenixCollateralMint(input.apiOrigin).then((mint) => readSwapTokenAccount({ ...input, mint, decimals: 6 })),
  ]);
  return {
    rentLamports: collateral.exists ? 0n : await readTokenAccountRent(input),
    tokenBalanceBaseUnits: token.amountBaseUnits,
  };
}
