import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import type { PerpsProviderId } from '@/config/appConfig';

const PREFIX = 'perpal.trade-action.v1.';
const pendingActionListeners = new Set<(owner: string, provider: TradeActionScope) => void>();

export type TradeActionScope = PerpsProviderId | 'wallet' | 'wallet-withdrawal';

export type PendingTradeAction = {
  readonly amountBaseUnits: string;
  readonly expiresAtMs: number;
  readonly idempotencyKey: string;
  /** The RPC-provided expiry height for recoverable swaps and Phoenix transactions. */
  readonly lastValidBlockHeight?: number;
  readonly orderMarket?: string;
  /** Phoenix order fee payer, or the second signer returning a revoked delegate’s reserve. */
  readonly phoenixDelegate?: string;
  readonly phoenixDelegation?: 'enable' | 'revoke';
  /**
   * `setup` is a migration reader and nothing writes it any more — it belonged to the removed Velocity
   * provider-setup step. It stays in the union and in `valid` below on purpose: a device that abandoned
   * that step still has such a record, and dropping the label would make `readPendingTradeAction` throw
   * "Stored trade preparation state is invalid." on a record that can otherwise be read and cleared.
   */
  readonly kind: 'conversion' | 'setup' | 'collateral' | 'fast-collateral' | 'trade' | 'close' |
    'withdraw' | 'withdraw-with-fee-payer' | 'phoenix-registration' | 'phoenix-order';
  /**
   * Phoenix balance immediately before a collateral deposit and the expected exact increase.
   * Present only for collateral records that remain locked through Phoenix's indexing phase.
   */
  readonly providerBalanceBeforeBaseUnits?: string | null;
  readonly expectedProviderCreditBaseUnits?: string | null;
  readonly owner: string;
  readonly provider: TradeActionScope;
  readonly signature: string;
  readonly signedTransactionBase64: string | null;
  /** The exact signed bytes passed simulation before this record was saved. */
  readonly skipBroadcastPreflight?: true;
  readonly updatedAtMs: number;
  readonly version: 1;
};

export async function readPendingTradeAction(
  owner: string,
  provider: TradeActionScope,
): Promise<PendingTradeAction | null> {
  const value = await SecureStore.getItemAsync(await key(owner, provider));
  if (value === null) return null;

  try {
    const record = JSON.parse(value) as unknown;
    if (!valid(record, owner, provider)) throw new Error('invalid record');
    return record;
  } catch {
    throw new Error('Stored trade preparation state is invalid.');
  }
}

export async function writePendingTradeAction(
  record: PendingTradeAction,
): Promise<void> {
  if (!valid(record, record.owner, record.provider)) {
    throw new Error('Trade preparation state is invalid.');
  }
  await SecureStore.setItemAsync(
    await key(record.owner, record.provider),
    JSON.stringify(record),
  );
  for (const listener of pendingActionListeners) listener(record.owner, record.provider);
  console.info('[Perpal recovery]', JSON.stringify({
    event: 'checkpoint',
    operation: 'trade_preparation',
    phase: `${record.provider}_${record.kind}_signed`,
  }));
}

export function subscribePendingTradeActions(listener: (owner: string, provider: TradeActionScope) => void): () => void {
  pendingActionListeners.add(listener);
  return () => { pendingActionListeners.delete(listener); };
}

export async function removePendingTradeAction(
  owner: string,
  provider: TradeActionScope,
): Promise<void> {
  await SecureStore.deleteItemAsync(await key(owner, provider));
}

async function key(owner: string, provider: TradeActionScope): Promise<string> {
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${owner}:${provider}`,
  );
  return `${PREFIX}${digest}`;
}

function valid(
  value: unknown,
  owner: string,
  provider: TradeActionScope,
): value is PendingTradeAction {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return record.version === 1 && record.owner === owner &&
    record.provider === provider &&
    ['conversion', 'setup', 'collateral', 'fast-collateral', 'trade', 'close', 'withdraw', 'withdraw-with-fee-payer', 'phoenix-registration', 'phoenix-order']
      .includes(String(record.kind)) &&
    (record.kind !== 'withdraw-with-fee-payer' || provider === 'wallet-withdrawal') &&
    (!['phoenix-registration', 'phoenix-order'].includes(String(record.kind)) || provider === 'phoenix') &&
    optionalInteger(record.providerBalanceBeforeBaseUnits) &&
    optionalUnsigned(record.expectedProviderCreditBaseUnits) &&
    (record.lastValidBlockHeight === undefined ||
      ((record.provider === 'wallet' || record.kind === 'phoenix-registration' || record.kind === 'phoenix-order') &&
        typeof record.lastValidBlockHeight === 'number' &&
        Number.isSafeInteger(record.lastValidBlockHeight) && record.lastValidBlockHeight > 0)) &&
    (record.orderMarket === undefined || (record.kind === 'phoenix-order' &&
      typeof record.orderMarket === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/u.test(record.orderMarket))) &&
    (record.phoenixDelegate === undefined || (record.kind === 'phoenix-order' &&
      typeof record.phoenixDelegate === 'string' && record.phoenixDelegate !== owner &&
      /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u.test(record.phoenixDelegate))) &&
    (record.phoenixDelegation === undefined || (record.kind === 'phoenix-order' &&
      record.orderMarket === undefined && (record.phoenixDelegation === 'enable' || record.phoenixDelegation === 'revoke'))) &&
    typeof record.amountBaseUnits === 'string' &&
    /^\d+$/u.test(record.amountBaseUnits) &&
    typeof record.signature === 'string' && record.signature.length > 0 &&
    typeof record.idempotencyKey === 'string' && record.idempotencyKey.length > 0 &&
    (record.signedTransactionBase64 === null ||
      typeof record.signedTransactionBase64 === 'string') &&
    (record.skipBroadcastPreflight === undefined ||
      (((provider === 'wallet' && record.kind === 'conversion') ||
        (record.kind === 'phoenix-order' && record.orderMarket !== undefined)) && record.skipBroadcastPreflight === true &&
        record.signedTransactionBase64 !== null && record.lastValidBlockHeight !== undefined)) &&
    Number.isSafeInteger(record.expiresAtMs) &&
    Number.isSafeInteger(record.updatedAtMs);
}

function optionalInteger(value: unknown): boolean {
  return value === undefined || value === null || (
    typeof value === 'string' && /^-?\d+$/u.test(value)
  );
}

function optionalUnsigned(value: unknown): boolean {
  return value === undefined || value === null || (
    typeof value === 'string' && /^\d+$/u.test(value)
  );
}
