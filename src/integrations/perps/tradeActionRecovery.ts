import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { publishConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';
import { base64 } from '@scure/base';
import { Transaction, VersionedTransaction } from '@solana/web3.js';
import { signedSolanaRpc, SolanaRpcError } from '@/integrations/api/signedSolanaRpc';
import {
  isJupiterSlippage,
  jupiterRouteIndex,
  SWAP_PRICE_MOVED,
  SWAP_PRICE_MOVED_MESSAGE,
} from '@/integrations/solana/jupiterSwapFailure';
import {
  readPendingTradeAction,
  removePendingTradeAction,
  type PendingTradeAction,
  type TradeActionScope,
} from '@/integrations/perps/tradeActionStorage';
import {
  readSubmittedTransactionStatus,
  storedLegacyTransactionIsCurrent,
  submitSignedLegacyTransaction,
  TransactionSigningError,
} from '@/integrations/solana/signedLegacyTransaction';
import type { SubmittedTransactionStatus, TransactionFailureDiagnostic } from '@/integrations/solana/transactionConfirmation';
import {
  FAST_DEPOSIT_INSTRUCTION_NAMES,
  submitSignedMultiAuthorityLegacyTransaction,
} from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import {
  storedVersionedTransactionIsCurrent,
  submitSignedVersionedTransaction,
} from '@/integrations/solana/signedVersionedTransaction';

export type TradeActionRecoveryStatus =
  | 'none'
  | 'pending'
  | 'indexing'
  | 'confirmed'
  | 'expired';

const WITHDRAWAL_RECOVERY_RPC_TIMEOUT_MS = 2_500;
const PHOENIX_RELAY_TIMEOUT_MS = 2_500;
const WALLET_SWAP_STATUS_TIMEOUT_MS = 2_500;
export const WALLET_SWAP_FAST_STATUS_WINDOW_MS = 8_000;

/**
 * What became of a signed transaction this device submitted, and a rebroadcast if it can still land.
 *
 * Expiry is decided by the transaction's blockhash, never by a clock. It used to be decided by
 * `record.expiresAtMs`, and that number is the *preview's* lifetime — 45 seconds measured from when the
 * plan was built, before the reader had even seen the review. Reading the review, sliding to confirm, a
 * Privy signing round trip, submission and a confirmation window routinely spend more than that, so a
 * transaction that was signed and sent would come back here past its deadline, and this deleted the only
 * record of it and reported `expired`. The panel above turns that into "Transfer expired. Funds
 * unmoved." — a claim about money that nothing had checked, on a transfer that may well have landed.
 *
 * A blockhash is valid for 150 slots from the moment it was fetched, so while it is alive the
 * transaction is landable and worth resending; once it is dead the transaction can never land. Paired
 * with the signature status read above — which has already established the transaction is not on chain —
 * a dead blockhash is a definitive answer rather than a guess, and it is what makes "funds unmoved" true
 * when the panel says it.
 */
type TradeActionRecoveryInput = {
  readonly owner: string;
  readonly provider: TradeActionScope;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
  readonly onRecord?: (record: PendingTradeAction) => void;
  readonly onConfirmedSlot?: (slot: number) => void;
  readonly isSwapRelayActive?: () => boolean;
  readonly observePhoenixOrder?: boolean;
};

export async function reconcilePendingTradeAction(input: TradeActionRecoveryInput): Promise<TradeActionRecoveryStatus> {
  try {
    return await reconcileStoredTradeAction(input);
  } catch (cause) {
    // A relay or RPC outage cannot tell us what happened to the original signature.
    if (input.provider === 'wallet-withdrawal' && cause instanceof SolanaRpcError) return 'pending';
    throw cause;
  }
}

async function reconcileStoredTradeAction(input: TradeActionRecoveryInput): Promise<TradeActionRecoveryStatus> {
  const record = await readPendingTradeAction(input.owner, input.provider);
  if (record === null) return 'none';
  input.onRecord?.(record);
  const walletSwap = record.provider === 'wallet' && record.kind === 'conversion';
  const swapAgeMs = Date.now() - record.updatedAtMs;
  const watchingFreshSwap = walletSwap && input.isSwapRelayActive?.() === true &&
    swapAgeMs >= 0 && swapAgeMs < WALLET_SWAP_FAST_STATUS_WINDOW_MS;
  const withdrawal = record.provider === 'wallet-withdrawal';
  const withdrawalRpcOptions = withdrawal ? {
    timeoutMs: WITHDRAWAL_RECOVERY_RPC_TIMEOUT_MS,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  } : {};
  const registration = record.kind === 'phoenix-registration';
  const phoenixOrder = record.kind === 'phoenix-order';
  if (phoenixOrder && input.observePhoenixOrder) return 'pending';
  let priceMoved = false;

  const statusInput = {
    rpcUrl: input.rpcUrl,
    signature: record.signature,
    signer: input.signer,
    onConfirmedSlot: (slot: number) => {
      requestWalletBalanceRefresh(record.owner, slot);
      if (withdrawal) publishConfirmedPortfolioActivity(record.owner, 'wallet');
      input.onConfirmedSlot?.(slot);
    },
    ...(walletSwap ? {
      operation: 'wallet_swap',
      requireConfirmedFailure: true,
      ...(watchingFreshSwap ? { recentOnly: true, timeoutMs: WALLET_SWAP_STATUS_TIMEOUT_MS } : {}),
      onFailure: (failure: TransactionFailureDiagnostic) => {
        priceMoved = isJupiterSlippage(failure, storedJupiterRouteIndex(record.signedTransactionBase64));
      },
    } : {}),
    ...(registration ? { operation: 'phoenix_registration', requireConfirmedFailure: true } : {}),
    ...(phoenixOrder ? {
      operation: 'phoenix_order', requireConfirmedFailure: true, timeoutMs: PHOENIX_RELAY_TIMEOUT_MS,
    } : {}),
    ...(withdrawal ? {
      operation: 'wallet_withdrawal', recentOnly: true, requireConfirmedFailure: true, ...withdrawalRpcOptions,
    } : {}),
    ...(record.kind === 'fast-collateral'
      ? {
          instructionNames: FAST_DEPOSIT_INSTRUCTION_NAMES,
          operation: 'phoenix_fast_deposit_recovery',
        }
      : {}),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  };
  let status: SubmittedTransactionStatus;
  try {
    status = await readSubmittedTransactionStatus(statusInput);
  } catch (cause) {
    if (watchingFreshSwap && cause instanceof SolanaRpcError) return 'pending';
    throw cause;
  }
  const settled = await settleObservedStatus(record, status, priceMoved);
  if (settled !== null) return settled;
  // The live relay handles this signature during the initial confirmation window.
  if (walletSwap && (status === 'processed' || watchingFreshSwap)) return 'pending';
  if ((phoenixOrder || withdrawal) && status === 'processed') return 'pending';

  // Nothing stored to inspect or resend, so the clock is the only bound there is — and here it is only
  // that: a limit on how long an untrackable record may linger, not a verdict on the transfer.
  if (record.signedTransactionBase64 === null) {
    if (Date.now() >= record.expiresAtMs) {
      await removePendingTradeAction(input.owner, input.provider);
      return 'expired';
    }
    return 'pending';
  }

  const versioned = record.kind === 'conversion' || record.kind === 'trade';
  const multipleAuthorities = record.kind === 'fast-collateral' || record.kind === 'withdraw-with-fee-payer' ||
    ((record.kind === 'collateral' || record.kind === 'phoenix-order') &&
      Transaction.from(base64.decode(record.signedTransactionBase64)).signatures.length > 1);
  const expirySlot = (walletSwap || registration || phoenixOrder) && record.lastValidBlockHeight !== undefined
    ? await finalizedTransactionExpirySlot(input, record.lastValidBlockHeight,
        phoenixOrder ? PHOENIX_RELAY_TIMEOUT_MS : undefined)
    : undefined;
  const current = expirySlot !== undefined
    ? expirySlot === null
    : versioned
    ? await storedVersionedTransactionIsCurrent({
        rpcUrl: input.rpcUrl,
        signedTransactionBase64: record.signedTransactionBase64,
        signer: input.signer,
      })
    : await storedLegacyTransactionIsCurrent({
        rpcUrl: input.rpcUrl,
        signedTransactionBase64: record.signedTransactionBase64,
        signer: input.signer,
        ...withdrawalRpcOptions,
      });
  if (!current) {
    // `processed` means a node has already observed execution. A dead recent blockhash prevents a new
    // landing, but it does not erase that observation; keep tracking until the cluster resolves it.
    if (status === 'processed') return 'pending';
    if (walletSwap || registration || phoenixOrder || withdrawal) {
      // A transaction can land between the first status read and the expiry check.
      const latest = await readSubmittedTransactionStatus({
        ...statusInput,
        recentOnly: false,
        ...(expirySlot === undefined || expirySlot === null ? {} : { minimumContextSlot: expirySlot }),
      });
      const settledAfterExpiry = await settleObservedStatus(record, latest, priceMoved);
      if (settledAfterExpiry !== null) return settledAfterExpiry;
      if (latest === 'processed') return 'pending';
    }
    await removePendingTradeAction(input.owner, input.provider);
    return 'expired';
  }

  if (registration || input.signal?.aborted) return 'pending';

  // The gateway caches each relay attempt. A new attempt ID keeps the exact signed transaction intact.
  const idempotencyKey = phoenixOrder
    ? `phoenix_${record.signature}_${Math.floor(Date.now() / 5_000)}`
    : record.idempotencyKey;

  // The original submission already asks each provider for bounded rebroadcasts. This resend covers
  // app/network interruption and carries the record's idempotency key, so it is the same request and
  // exact signed bytes rather than a second financial action.
  try {
    const result = versioned
      ? await submitSignedVersionedTransaction({
          expectedSignature: record.signature,
          idempotencyKey: record.idempotencyKey,
          owner: record.owner,
          rpcUrl: input.rpcUrl,
          signedTransactionBase64: record.signedTransactionBase64,
          signer: input.signer,
          waitForConfirmation: false,
          // Preserve the request body for older checkpoints. Their idempotency keys include
          // the original retry options, so they must still use the old bounded retry count.
          ...(walletSwap && record.lastValidBlockHeight !== undefined
            ? { providerMaxRetries: null, submissionTimeoutMs: 5_000 } : {}),
          ...(record.skipBroadcastPreflight === true ? { skipBroadcastPreflight: true as const } : {}),
        })
      : multipleAuthorities
        ? await submitSignedMultiAuthorityLegacyTransaction({
            expectedSignature: record.signature,
            idempotencyKey,
            owner: record.phoenixDelegate ?? record.owner,
            requestSigner: input.signer,
            rpcUrl: input.rpcUrl,
            signedTransactionBase64: record.signedTransactionBase64,
            waitForConfirmation: false,
            ...withdrawalRpcOptions,
          })
        : await submitSignedLegacyTransaction({
          expectedSignature: record.signature,
          idempotencyKey,
          owner: record.phoenixDelegate ?? record.owner,
          rpcUrl: input.rpcUrl,
          signedTransactionBase64: record.signedTransactionBase64,
          signer: input.signer,
          waitForConfirmation: false,
          ...withdrawalRpcOptions,
            ...(phoenixOrder && record.lastValidBlockHeight !== undefined ? {
              providerMaxRetries: null,
              ...(record.skipBroadcastPreflight === true ? { skipBroadcastPreflight: true as const } : {}),
              timeoutMs: PHOENIX_RELAY_TIMEOUT_MS,
              ...(input.signal === undefined ? {} : { signal: input.signal }),
            } : {}),
        });
    if (result.status === 'confirmed') {
      if (tracksPhoenixCredit(record)) return 'indexing';
      await removePendingTradeAction(input.owner, input.provider);
      return 'confirmed';
    }
    return 'pending';
  } catch (cause) {
    if ((walletSwap || phoenixOrder || withdrawal) && cause instanceof SolanaRpcError) return 'pending';
    if (cause instanceof SolanaRpcError && cause.code.startsWith('rpc_-')) {
      await removePendingTradeAction(input.owner, input.provider);
      throw new TransactionSigningError(
        'The stored transaction was rejected before submission.',
        'submission_rejected',
      );
    }
    throw cause;
  }
}

async function settleObservedStatus(
  record: PendingTradeAction, status: SubmittedTransactionStatus, priceMoved: boolean,
): Promise<'confirmed' | 'indexing' | null> {
  if (status === 'confirmed') {
    if (tracksPhoenixCredit(record)) return 'indexing';
    await removePendingTradeAction(record.owner, record.provider);
    return 'confirmed';
  }
  if (status === 'failed') {
    await removePendingTradeAction(record.owner, record.provider);
    if (priceMoved) throw new TransactionSigningError(SWAP_PRICE_MOVED_MESSAGE, SWAP_PRICE_MOVED);
    throw new TransactionSigningError(
      'The previous trade preparation transaction failed on-chain.',
      'transaction_failed',
    );
  }
  return null;
}

function storedJupiterRouteIndex(signedTransactionBase64: string | null): number {
  if (signedTransactionBase64 === null) return -1;
  try {
    return jupiterRouteIndex(VersionedTransaction.deserialize(base64.decode(signedTransactionBase64)));
  } catch {
    return -1;
  }
}

async function finalizedTransactionExpirySlot(
  input: { readonly rpcUrl: string; readonly signer: GatewayRequestSigner; readonly signal?: AbortSignal },
  lastValidBlockHeight: number,
  timeoutMs?: number,
): Promise<number | null> {
  const epoch = await signedSolanaRpc<{ readonly blockHeight: number; readonly absoluteSlot: number }>({
    ...input, method: 'getEpochInfo', params: [{ commitment: 'finalized' }],
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  // An unavailable or lagging read cannot establish that it is safe to replace a signature.
  if (!Number.isSafeInteger(epoch.blockHeight) || epoch.blockHeight < 0 ||
    !Number.isSafeInteger(epoch.absoluteSlot) || epoch.absoluteSlot < 0) throw new Error('Block height unavailable.');
  return epoch.blockHeight > lastValidBlockHeight ? epoch.absoluteSlot : null;
}

function tracksPhoenixCredit(record: {
  readonly expectedProviderCreditBaseUnits?: string | null;
  readonly provider: TradeActionScope;
  readonly providerBalanceBeforeBaseUnits?: string | null;
}): boolean {
  return record.provider === 'phoenix' &&
    typeof record.providerBalanceBeforeBaseUnits === 'string' &&
    typeof record.expectedProviderCreditBaseUnits === 'string';
}
