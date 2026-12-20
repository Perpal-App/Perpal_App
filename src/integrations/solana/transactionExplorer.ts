import { base58 } from '@scure/base';

import explorers from '@/config/explorers.json';

export type TransactionNetwork = 'mainnet' | 'devnet';

export function validTransactionHash(value: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/u.test(value)) return false;
  const bytes = base58.decode(value);
  return bytes.length === 64 && bytes.some(byte => byte !== 0);
}

export function transactionUrl(signature: string, network: TransactionNetwork): string | null {
  if (!validTransactionHash(signature) || (network !== 'mainnet' && network !== 'devnet')) return null;
  const { solscanOrigin } = explorers;
  if (!/^https:\/\/solscan\.io$/u.test(solscanOrigin)) return null;
  return solscanOrigin + '/tx/' + signature + (network === 'devnet' ? '?cluster=devnet' : '');
}
