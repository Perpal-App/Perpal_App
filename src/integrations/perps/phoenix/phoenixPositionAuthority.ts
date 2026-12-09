import { decodeTrader, type Authority } from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';

import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';

import type { PhoenixOrderPlan } from './phoenixOrder';
import { verifiedPhoenixClient, type PhoenixRpc } from './phoenixTransactions';

type CrossOrder = Pick<PhoenixOrderPlan, 'isolated' | 'walletFunding' | 'takeProfit' | 'stopLoss'>;

/** The first release delegates the existing cross account only. */
export function supportsPhoenixOneTap(plan: CrossOrder): boolean {
  return plan.isolated === null && plan.walletFunding === undefined &&
    plan.takeProfit === null && plan.stopLoss === null;
}

export async function readPhoenixCrossTrader(input: PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
}) {
  const { client } = await verifiedPhoenixClient(input.apiOrigin);
  const address = await client.pda.getTraderAddress({
    authority: input.account as Authority, traderPdaIndex: 0, subaccountIndex: 0,
  });
  const { value } = await signedSolanaRpc<{ readonly value: null | {
    readonly owner: string;
    readonly data: readonly [string, 'base64'];
  } }>({
    ...input, method: 'getAccountInfo', params: [address, { encoding: 'base64', commitment: 'confirmed' }],
  });
  if (value === null) return null;
  if (value.owner !== client.pda.getProgramAddress() || value.data?.[1] !== 'base64') {
    throw new Error('Phoenix account could not be verified.');
  }
  const trader = decodeTrader(base64.decode(value.data[0]));
  if (trader.authority !== input.account || trader.traderPdaIndex !== 0 || trader.traderSubaccountIndex !== 0) {
    throw new Error('Phoenix account could not be verified.');
  }
  return trader;
}

export function assertPhoenixPositionAuthority(
  trader: Awaited<ReturnType<typeof readPhoenixCrossTrader>>,
  delegate: string,
) {
  if (trader?.positionAuthority !== delegate || !trader.disablePositionAuthoritySwap) {
    throw new Error('One-tap access changed.');
  }
}
