import type { VersionedTransaction } from '@solana/web3.js';

import { JUPITER_SWAP_PROGRAM_ID } from '@/integrations/solana/programIds';
import type { TransactionFailureDiagnostic } from '@/integrations/solana/transactionConfirmation';

export const SWAP_PRICE_MOVED = 'swap_price_moved';
export const SWAP_PRICE_MOVED_MESSAGE = 'Price moved. Refreshing quote.';

export function jupiterRouteIndex(transaction: VersionedTransaction): number {
  const { compiledInstructions, staticAccountKeys } = transaction.message;
  return compiledInstructions.findIndex(({ programIdIndex }) =>
    staticAccountKeys[programIdIndex]?.toBase58() === JUPITER_SWAP_PROGRAM_ID,
  );
}

export function isJupiterSlippage(
  failure: TransactionFailureDiagnostic,
  routeIndex: number,
): boolean {
  return routeIndex >= 0 && failure.instructionIndex === routeIndex && failure.customCode === 6001;
}
