import { parseAmount } from '@/domain/money/amount';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { publishConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  fetchFreshPhoenixAccount,
  type PhoenixPortfolioSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolio';
import {
  publishPhoenixAccountSnapshot,
  refreshPhoenixPortfolioSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import {
  readPendingTradeAction,
  removePendingTradeAction,
  type PendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import { readSubmittedTransactionStatus } from '@/integrations/solana/transactionConfirmation';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

type PhoenixDepositSettlementStatus =
  | 'none'
  | 'chain-confirming'
  | 'indexing'
  | 'credited'
  | 'failed';

type PhoenixDepositLifecycleResult = {
  readonly fast: boolean;
  readonly signature: string | null;
  readonly status: PhoenixDepositSettlementStatus;
};

/** Root-owned exact-byte recovery followed by provider-credit settlement. */
export async function recoverPhoenixDepositLifecycle(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly portfolio: PhoenixPortfolioSnapshot;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
}): Promise<PhoenixDepositLifecycleResult> {
  const record = await readPendingTradeAction(input.account, 'phoenix');
  if (!isTrackedDeposit(record)) return { fast: false, signature: null, status: 'none' };
  const identity = {
    fast: record.kind === 'fast-collateral',
    signature: record.signature,
  };

  let chainConfirmed = false;
  try {
    const recovery = await reconcilePendingTradeAction({
      owner: input.account,
      provider: 'phoenix',
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (recovery === 'expired') return { ...identity, status: 'failed' };
    chainConfirmed = recovery === 'indexing';
  } catch (cause) {
    if (cause instanceof TransactionSigningError && (
      cause.code === 'transaction_failed' || cause.code === 'submission_rejected'
    )) return { ...identity, status: 'failed' };
    throw cause;
  }

  return {
    ...identity,
    status: await reconcilePhoenixDepositSettlement({
      ...input,
      chainConfirmed,
    }),
  };
}

/**
 * Keeps a collateral deposit locked after Solana confirmation until Phoenix reflects its exact credit.
 *
 * Normal root polling already has a full portfolio snapshot. If it is still stale, settlement requests
 * only `/account` rather than repeating account + positions + orders, publishes those account fields
 * immediately, and refreshes the heavier lists once after credit.
 */
async function reconcilePhoenixDepositSettlement(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly chainConfirmed?: boolean;
  readonly portfolio?: PhoenixPortfolioSnapshot;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
}): Promise<PhoenixDepositSettlementStatus> {
  const record = await readPendingTradeAction(input.account, 'phoenix');
  if (!isTrackedDeposit(record)) return 'none';

  if (input.chainConfirmed !== true) {
    const chain = await readSubmittedTransactionStatus({
      rpcUrl: input.rpcUrl,
      signature: record.signature,
      signer: input.signer,
      onConfirmedSlot: (slot) => requestWalletBalanceRefresh(input.account, slot),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (chain === 'failed') {
      await removePendingTradeAction(input.account, 'phoenix');
      return 'failed';
    }
    if (chain !== 'confirmed') return 'chain-confirming';
  }

  if (input.portfolio !== undefined && creditReflected(record, input.portfolio)) {
    await finishCredit(record, input.account, input.apiOrigin);
    return 'credited';
  }

  const accountSnapshot = await fetchFreshPhoenixAccount(
    input.apiOrigin,
    input.account,
    input.signal,
  );
  const published = publishPhoenixAccountSnapshot({
    account: input.account,
    apiOrigin: input.apiOrigin,
    snapshot: accountSnapshot,
  });
  if (published === null || !creditReflected(record, published)) return 'indexing';

  await finishCredit(record, input.account, input.apiOrigin);
  return 'credited';
}

function isTrackedDeposit(record: PendingTradeAction | null): record is PendingTradeAction & {
  readonly expectedProviderCreditBaseUnits: string;
  readonly providerBalanceBeforeBaseUnits: string;
} {
  return record !== null &&
    (record.kind === 'collateral' || record.kind === 'fast-collateral') &&
    typeof record.expectedProviderCreditBaseUnits === 'string' &&
    typeof record.providerBalanceBeforeBaseUnits === 'string';
}

function creditReflected(
  record: PendingTradeAction & {
    readonly expectedProviderCreditBaseUnits: string;
    readonly providerBalanceBeforeBaseUnits: string;
  },
  account: { readonly balance: string },
): boolean {
  const balance = parseAmount(account.balance, 6).baseUnits;
  const expected = BigInt(record.providerBalanceBeforeBaseUnits) +
    BigInt(record.expectedProviderCreditBaseUnits);
  return balance >= expected;
}

async function finishCredit(
  record: PendingTradeAction,
  account: string,
  apiOrigin: string,
): Promise<void> {
  await removePendingTradeAction(account, 'phoenix');
  publishConfirmedPortfolioActivity(account, 'wallet');
  if (__DEV__) {
    console.info('[Perpal Phoenix deposit]', JSON.stringify({
      durationMs: Math.max(0, Date.now() - record.updatedAtMs),
      event: 'credit_reflected',
      route: record.kind === 'fast-collateral' ? 'fast' : 'private',
    }));
  }
  // Account fields are already authoritative and visible. Refresh the heavier position/order arrays in
  // the background; they must not sit in front of the newly tradeable balance.
  void refreshPhoenixPortfolioSnapshot({
    account,
    apiOrigin,
    forceNetwork: true,
  }).catch(() => undefined);
}
