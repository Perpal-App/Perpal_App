import { validTransactionHash } from '@/integrations/solana/transactionExplorer';
import type { InAppNotificationCorrelation } from './inAppNotifications';
import { privateIdentifier } from './privateIdentifier';

// Notification storage contains only digests. Keep the current wallet's recent mainnet
// references in memory so details can open immediately, even before an indexer catches up.
const recent = new Map<string, string>();

export function clearTransactionReferences() {
  recent.clear();
}

export function transactionKey(signature: string) {
  return 'solana-transaction:' + privateIdentifier('solana-transaction', signature);
}

export function rememberTransactions(refs: readonly InAppNotificationCorrelation[]) {
  for (const { namespace, value } of refs) {
    if (namespace !== 'solana-transaction' || !validTransactionHash(value)) continue;
    recent.set(transactionKey(value), value);
    if (recent.size > 80) recent.delete(recent.keys().next().value!);
  }
}

export function rememberedTransaction(keys: readonly string[]) {
  for (const key of keys) {
    const signature = recent.get(key);
    if (signature) return signature;
  }
  return null;
}
