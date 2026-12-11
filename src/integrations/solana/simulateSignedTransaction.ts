import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';

import { assertWalletApprovalCurrent, type WalletApproval } from './reviewedWalletMessage';
import { TransactionSigningError } from './transactionSigningError';

export function hasFreshTransactionPreflight(startedAtMs: number): boolean {
  const elapsed = performance.now() - startedAtMs;
  return elapsed >= 0 && elapsed < 8_000;
}

export async function assertUnsignedWalletSimulation(input: {
  readonly transactionBase64: string;
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner;
  readonly traceId?: string;
  readonly approval: WalletApproval;
}): Promise<void> {
  assertWalletApprovalCurrent(input.approval);
  const remaining = input.approval.expiresAtMs === undefined ? 5_000 : input.approval.expiresAtMs - Date.now();
  const { value } = await signedSolanaRpc<{ readonly value?: { readonly err?: unknown } }>({
    method: 'simulateTransaction',
    params: [input.transactionBase64, {
      commitment: 'confirmed', encoding: 'base64', replaceRecentBlockhash: false, sigVerify: false,
    }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    logSimulationFailure: false,
    timeoutMs: Math.max(1, Math.min(5_000, remaining)),
    ...(input.approval.signal === undefined ? {} : { signal: input.approval.signal }),
    ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
  });
  assertWalletApprovalCurrent(input.approval);
  assertSimulationSuccess(value?.err);
}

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
  assertSimulationSuccess(preview.value?.err);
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

function assertSimulationSuccess(error: unknown) {
  if (error === 'BlockhashNotFound') {
    throw new TransactionSigningError('The transaction needs a fresh blockhash. Review it again.', 'blockhash_expired');
  }
  if (error === 'InsufficientFundsForFee' ||
      (error !== null && typeof error === 'object' && 'InsufficientFundsForRent' in error)) {
    throw new TransactionSigningError('Add SOL for fees and rent.', 'insufficient_sol');
  }
  if (error !== null) {
    throw new TransactionSigningError('The final transaction check failed.', 'simulation_failed');
  }
}
