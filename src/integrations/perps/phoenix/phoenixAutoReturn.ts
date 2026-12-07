import { parseAmount } from '@/domain/money/amount';
import { readPendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { confirmSignature } from '@/integrations/solana/transactionConfirmation';

import { refreshPhoenixPortfolioSnapshot } from './phoenixPortfolioStore';
import { withPhoenixAction, type PhoenixRpc } from './phoenixTransactions';
import {
  ensurePhoenixCollateralInWallet,
  hasPendingPhoenixWithdrawal,
  type PhoenixReleaseReceipt,
} from './phoenixWithdrawal';

/** How often, and how long, the account is re-read for a close to settle before funds are returned. */
const SETTLE_POLL_MS = 1_200;
const SETTLE_ATTEMPTS = 4;

export type PhoenixAutoReturnInput = PhoenixRpc & {
  /** The main wallet: it owns the trading account, pays the fee, and receives the USDC. */
  readonly account: string;
  readonly apiOrigin: string;
  readonly mint: string;
  readonly publicSigner: () => Promise<PublicMultiAuthorityLegacySigner>;
  readonly closeOrderId: string;
  readonly closeSignature?: string;
  readonly reviewedFeeBaseUnits: bigint;
  readonly reviewedUntilMs: number;
};

/**
 * Returns a flat trading account's USDC to the main wallet once the close the reader confirmed has settled.
 *
 * Waits for the approved close signature, then checks the indexed positions and opening orders. The
 * withdrawal revalidates the free balance and fees before signing. Saved withdrawals use their existing
 * recovery path.
 */
export async function returnIdlePhoenixCollateral(input: PhoenixAutoReturnInput): Promise<PhoenixReleaseReceipt | null> {
  const rpc = { rpcUrl: input.rpcUrl, signer: input.signer, ...(input.signal === undefined ? {} : { signal: input.signal }) };
  const pendingClose = input.closeSignature === undefined ? await readPendingTradeAction(input.account, 'phoenix') : null;
  const signature = input.closeSignature ?? (pendingClose?.kind === 'phoenix-order' &&
    pendingClose.idempotencyKey === input.closeOrderId ? pendingClose.signature : undefined);
  if (signature === undefined || await hasPendingPhoenixWithdrawal(input.account)) return null;
  const status = await confirmSignature({
    ...rpc, signature, fastConfirmation: true, failureMessage: 'The close did not settle.', operation: 'phoenix_close',
  });
  if (status !== 'confirmed' || Date.now() >= input.reviewedUntilMs) return null;

  let available = 0n;
  for (let attempt = 0; ; attempt++) {
    // Published to the shared store too, so every screen sees the account the moment it clears.
    const account = await refreshPhoenixPortfolioSnapshot({
      account: input.account, apiOrigin: input.apiOrigin, forceNetwork: true,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    // A leftover reduce-only order cannot open anything once the account is flat, so it does not hold funds back.
    const flat = account.positions.length === 0 && account.orders.every((order) => order.reduceOnly);
    if (flat) {
      available = account.initialized ? parseAmount(account.availableToWithdraw, 6).baseUnits : 0n;
      break;
    }
    if (attempt + 1 >= SETTLE_ATTEMPTS) throw new Error('The close is still settling.');
    await wait(SETTLE_POLL_MS, input.signal);
  }

  if (available <= input.reviewedFeeBaseUnits) return null;
  return withPhoenixAction(input.account, async () => {
    const pending = await readPendingTradeAction(input.account, 'phoenix');
    if (pending !== null && pending.signature !== signature) return null;
    return ensurePhoenixCollateralInWallet(null, {
      ...rpc,
      account: input.account,
      apiOrigin: input.apiOrigin,
      feePayer: input.account,
      mint: input.mint,
      onlyIdle: true,
      publicSigner: input.publicSigner,
      reviewedFeeBaseUnits: input.reviewedFeeBaseUnits,
      reviewedGross: available,
      reviewedUntilMs: input.reviewedUntilMs,
    });
  });
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    const cancel = () => {
      clearTimeout(timer);
      reject(new Error('Cancelled.'));
    };
    signal?.addEventListener('abort', cancel, { once: true });
  });
}
