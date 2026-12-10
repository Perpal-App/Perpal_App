import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';

import { TransactionSigningError } from './transactionSigningError';

export async function assertSignedTransactionSimulation(input: {
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner;
  readonly signedTransactionBase64: string;
  readonly feeLimit?: { readonly messageBase64: string; readonly lamports: bigint };
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}): Promise<void> {
  const preview = await signedSolanaRpc<{ readonly value: { readonly err: unknown; readonly fee?: number | null } }>({
    method: 'simulateTransaction',
    params: [
      input.signedTransactionBase64,
      { commitment: 'confirmed', encoding: 'base64', replaceRecentBlockhash: false, sigVerify: true },
    ],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
  });
  if (preview.value.err === 'BlockhashNotFound') {
    throw new TransactionSigningError('The transaction needs a fresh blockhash. Review it again.', 'blockhash_expired');
  }
  if (preview.value.err === 'InsufficientFundsForFee' ||
      (preview.value.err !== null && typeof preview.value.err === 'object' && 'InsufficientFundsForRent' in preview.value.err)) {
    throw new TransactionSigningError('Add SOL for fees and rent.', 'insufficient_sol');
  }
  if (preview.value.err !== null) {
    throw new TransactionSigningError('The final transaction check failed.', 'simulation_failed');
  }
  if (input.feeLimit === undefined) return;
  // The starting budget can depend on the instruction count, even if the unit price is identical.
  const fee = preview.value.fee ?? (await signedSolanaRpc<{ readonly value: number | null }>({
    method: 'getFeeForMessage',
    params: [input.feeLimit.messageBase64, { commitment: 'confirmed' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
  })).value;
  if (fee === null || !Number.isSafeInteger(fee) || fee <= 0 || BigInt(fee) > input.feeLimit.lamports) {
    throw new TransactionSigningError('Network fee changed.', 'wallet_fee_changed');
  }
}
