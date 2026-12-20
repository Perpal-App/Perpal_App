import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { transactionKey } from '@/storage/transactionReferences';
import { validTransactionHash } from './transactionExplorer';

export type WalletCursor = readonly { address: string; before?: string }[];
const LIMIT = 40;

/** Match a stored digest exactly. Only advance accounts that have more history to search. */
export async function findWalletTransaction(
  keys: readonly string[], wallets: WalletCursor, rpcUrl: string, signer: GatewayRequestSigner,
  signal: AbortSignal,
): Promise<{ hash: string } | { older: WalletCursor } | 'unavailable'> {
  const results = await Promise.allSettled(wallets.map(async ({ address, before }) => {
    const entries = await signedSolanaRpc<{ signature: string }[]>({
      method: 'getSignaturesForAddress',
      params: [address, { commitment: 'confirmed', limit: LIMIT, ...(before ? { before } : {}) }],
      rpcUrl, signer, signal,
    });
    if (!Array.isArray(entries) || entries.length > LIMIT) throw Error('Invalid history.');
    for (const { signature } of entries) {
      if (typeof signature !== 'string' || !validTransactionHash(signature)) continue;
      if (keys.includes(transactionKey(signature))) return { hash: signature };
    }
    const last = entries.at(-1)?.signature;
    if (entries.length === LIMIT && last && last !== before && validTransactionHash(last)) {
      return { older: { address, before: last } };
    }
    return null;
  }));
  const older: { address: string; before: string }[] = [];
  for (const result of results) {
    if (result.status !== 'fulfilled' || !result.value) continue;
    if (result.value.hash) return { hash: result.value.hash };
    if (result.value.older) older.push(result.value.older);
  }
  if (results.some(result => result.status === 'rejected')) throw Error('History unavailable.');
  return older.length ? { older } : 'unavailable';
}
