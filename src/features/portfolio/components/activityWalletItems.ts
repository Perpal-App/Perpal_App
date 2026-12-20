import { formatAmountWithCommas } from '@/domain/money/amount';
import type { ActivityFact, ActivityItem } from '@/features/portfolio/components/activityItems';
import { rememberedTransaction } from '@/storage/transactionReferences';
import { validTransactionHash, type TransactionNetwork } from '@/integrations/solana/transactionExplorer';
import type { SolanaWalletActivity } from '@/integrations/solana/solanaWalletActivity';
import type { WalletAssetAmount } from '@/integrations/solana/solanaWalletActivityParser';

/**
 * The history's rows for the wallet's own chain transactions: swaps, transfers between the app's wallets,
 * sends and receives, and perps trades made from the main wallet (never shown as a send). Split from
 * `activityItems`, which merges these with the venue's and this device's events.
 */
export function walletItem(item: SolanaWalletActivity): ActivityItem {
  const action = item.action;
  const shared = {
    createdAtMs: item.createdAtMs,
    id: `solana:${item.id}`,
    outcome: item.outcome,
  } as const;

  if (action.type === 'swap') {
    return {
      ...shared,
      detail: `Received ${assetAmount(action.received)}`,
      facts: [
        { label: 'Paid', value: assetAmount(action.spent) },
        { label: 'Received', value: assetAmount(action.received) },
        hashFact(item.signature),
      ],
      kind: 'swap',
      // The pair alone, with the two tokens' logos beside it on the row: no verb, the arrow says it.
      pair: { from: action.spent.mint, to: action.received.mint },
      title: `${action.spent.symbol} → ${action.received.symbol}`,
      // Unsigned: an exchange is neither a gain nor a loss, and the row's neutral tone says so.
      value: assetAmount(action.spent),
    };
  }

  if (action.type === 'transfer') {
    return {
      ...shared,
      detail: null,
      facts: [
        addressFact('From', action.fromAddress),
        addressFact('To', action.toAddress),
        hashFact(item.signature),
      ],
      kind: 'transfer',
      // No symbol: the amount beside it already carries one, and spelling it out here is what made
      // "Moved SOL to main wallet" wrap onto a second line for no added information.
      title: `Moved to ${action.to} wallet`,
      value: assetAmount(action.amount),
    };
  }

  if (action.type === 'phoenix_deposit') {
    return {
      ...shared,
      detail: null,
      facts: [{ label: 'To', value: 'Trading account' }, hashFact(item.signature)],
      kind: 'funding',
      title: 'Moved to trading',
      value: `-${assetAmount(action.amount)}`,
    };
  }

  if (action.type === 'perps') {
    const margin = action.usdc === null ? null : assetAmount(action.usdc);
    return {
      ...shared,
      detail: null,
      facts: [
        { label: 'Type', value: 'Perps trade' },
        ...(margin === null ? [] : [{ label: 'Margin', value: margin }]),
        hashFact(item.signature),
      ],
      kind: 'trade',
      title: 'Perps trade',
      value: margin === null ? null : `-${margin}`,
    };
  }
  if (action.type === 'phoenix_withdrawal') {
    return {
      ...shared,
      detail: null,
      facts: [{ label: 'From', value: 'Trading account' }, hashFact(item.signature)],
      kind: 'withdrawal',
      title: 'Back in wallet',
      value: `+${assetAmount(action.amount)}`,
    };
  }

  const receiving = action.type === 'receive';
  return {
    ...shared,
    detail: null,
    facts: [
      ...(action.counterparty === null ? [] : [addressFact(receiving ? 'From' : 'To', action.counterparty)]),
      hashFact(item.signature),
    ],
    kind: receiving ? 'funding' : 'withdrawal',
    title: receiving ? 'Received' : 'Sent',
    value: `${receiving ? '+' : '-'}${assetAmount(action.amount)}`,
  };
}

/** A local trade can hide the wallet row carrying its transaction. Keep that link on the trade. */
export function withTransaction(
  item: ActivityItem, keys: readonly string[], wallet: readonly SolanaWalletActivity[],
): ActivityItem {
  const signature = rememberedTransaction(keys) ?? wallet.find(row => keys.includes(row.correlationKey))?.signature;
  return signature && validTransactionHash(signature) ? { ...item, facts: [...item.facts, hashFact(signature)] } : item;
}

/** A wallet address, shortened to its first and last six; tapping the row copies it whole. */
function addressFact(label: 'From' | 'To', address: string): ActivityFact {
  return { label, value: shortened(address), copy: address };
}

/** The transaction's signature, shortened the same way and copied whole. */
export function hashFact(signature: string, network: TransactionNetwork = 'mainnet'): ActivityFact {
  return { label: 'Transaction', value: shortened(signature), copy: signature, network };
}

function shortened(value: string): string {
  return value.length > 15 ? `${value.slice(0, 6)}…${value.slice(-6)}` : value;
}

function assetAmount(amount: WalletAssetAmount): string {
  return `${formatAmountWithCommas(amount)} ${amount.symbol}`;
}

/** USDC moved between the wallet and the trading account: plumbing, not a send, receive or deposit. */
export function isTradingAccountTransfer(item: SolanaWalletActivity): boolean {
  return item.action.type === 'phoenix_deposit' || item.action.type === 'phoenix_withdrawal';
}
