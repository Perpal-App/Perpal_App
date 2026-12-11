import { base64 } from '@scure/base';
import type { VersionedTransaction } from '@solana/web3.js';

import {
  signedSolanaRpcBatch, type SignedRpcBatchResult,
} from '@/integrations/api/signedSolanaRpc';
import { decodeSwapRent, swapRentRequest } from '@/integrations/solana/stablecoinSwapBalances';
import { StablecoinSwapError } from '@/integrations/solana/stablecoinSwapTypes';

export function swapFeeRequest(transaction: VersionedTransaction) {
  return {
    method: 'getFeeForMessage',
    params: [base64.encode(transaction.message.serialize()), { commitment: 'confirmed' }],
  };
}

export function swapSimulationRequest(bytes: Uint8Array) {
  return {
    method: 'simulateTransaction',
    params: [
      base64.encode(bytes),
      { commitment: 'confirmed', encoding: 'base64', replaceRecentBlockhash: true, sigVerify: false },
    ],
  };
}

export function swapRpcValue<T>(row: SignedRpcBatchResult<unknown> | undefined): T {
  if (row?.ok === true && row.value !== undefined) return row.value as T;
  if (row?.ok === false) throw row.error;
  throw new StablecoinSwapError('Swap verification is unavailable.', 'simulation_failed');
}

export async function readSwapPreview(
  input: Pick<Parameters<typeof signedSolanaRpcBatch>[0], 'rpcUrl' | 'signer' | 'signal' | 'traceId'>,
  transaction: VersionedTransaction,
  bytes: Uint8Array,
  inputAccountBytes: number | null,
  outputAccountBytes: number | null,
) {
  const rentSizes = [...new Set([0, inputAccountBytes, outputAccountBytes])].filter((size) => size !== null);
  const [fee, simulation, ...rents] = await signedSolanaRpcBatch<unknown>({
    ...input, timeoutMs: 12_000,
    requests: [swapFeeRequest(transaction), swapSimulationRequest(bytes), ...rentSizes.map(swapRentRequest)],
  });
  const rent = (size: number | null) => size === null ? 0n : decodeSwapRent(swapRpcValue(rents[rentSizes.indexOf(size)]));
  const lamports = swapRpcValue<{ readonly value: number | null }>(fee).value;
  if (lamports === null) throw new StablecoinSwapError('Quote expired. Refreshing.', 'quote_stale');
  return {
    fee: lamports,
    feePayerRent: rent(0),
    inputRent: rent(inputAccountBytes),
    outputRent: rent(outputAccountBytes),
    // The caller checks funding first so a simulation failure preserves the specific funding error.
    simulation,
  };
}
