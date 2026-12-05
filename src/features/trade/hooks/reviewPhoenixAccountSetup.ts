import * as Crypto from 'expo-crypto';
import { Alert } from 'react-native';

import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { preparePhoenixRegistration, submitPhoenixRegistration } from '@/integrations/perps/phoenix/phoenixRegistration';
import { withPhoenixAction, type PhoenixRpc } from '@/integrations/perps/phoenix/phoenixTransactions';
import { readPendingTradeAction, removePendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import type { TradingSession } from '@/wallet/trading/TradingSessionContext';

/** Phoenix co-signs this restricted setup message before the first order can be funded. */
export async function reviewPhoenixAccountSetup(input: PhoenixRpc & {
  readonly owner: string;
  readonly apiOrigin: string;
  readonly phoenixSigner: TradingSession['phoenixSigner'];
  readonly signal: AbortSignal;
}): Promise<'cancelled' | 'confirmed' | 'pending'> {
  const registration = { ...input, payer: input.owner, trader: input.owner };
  const plan = await preparePhoenixRegistration(registration);
  const expiresAtMs = Date.now() + 45_000;
  if (!await confirmSetup(plan.feeLamports, plan.rentLamports, input.signal) || input.signal.aborted) {
    return 'cancelled';
  }
  return withPhoenixAction(input.owner, async () => {
    if (await readPendingTradeAction(input.owner, 'phoenix') !== null) return 'pending';
    const result = await submitPhoenixRegistration({
      ...registration, plan, expiresAtMs, idempotencyKey: Crypto.randomUUID(),
      publicSigner: await input.phoenixSigner(plan.onboarder),
    });
    if (result.status !== 'confirmed') return 'pending';
    await removePendingTradeAction(input.owner, 'phoenix');
    return 'confirmed';
  });
}

function confirmSetup(fee: bigint, rent: bigint, signal: AbortSignal): Promise<boolean> {
  const sol = (lamports: bigint) => `${formatAmount(amountFromBaseUnits(lamports, 9))} SOL`;
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const cancel = () => finish(false);
    const finish = (approved: boolean) => {
      signal.removeEventListener('abort', cancel);
      resolve(approved);
    };
    signal.addEventListener('abort', cancel, { once: true });
    Alert.alert('Set up Phoenix trading?', `Network fee ${sol(fee)}\nAccount rent ${sol(rent)}`, [
      { text: 'Cancel', style: 'cancel', onPress: cancel },
      { text: 'Approve setup', onPress: () => finish(true) },
    ], { cancelable: true, onDismiss: cancel });
  });
}
