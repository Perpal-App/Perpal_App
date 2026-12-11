import { decodeTrader, type Authority } from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';

import { readAppConfig } from '@/config/appConfig';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';

import type { PhoenixOrderPlan } from './phoenixOrder';
import { verifiedPhoenixClient, type PhoenixRpc } from './phoenixTransactions';

export async function verifyOrderDelegate(
  input: Omit<PhoenixRpc, 'rpcUrl'> & { readonly account: string; readonly apiOrigin: string }, delegate: string,
) {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Trading configuration is unavailable.');
  assertPhoenixPositionAuthority(await readPhoenixCrossTrader({ ...input, rpcUrl: config.value.api.rpcUrl }), delegate);
}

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
  return decodePhoenixCrossTrader(value, input.account, client.pda.getProgramAddress());
}

export function decodePhoenixCrossTrader(
  value: { readonly owner: string; readonly data: readonly [string, string] } | null,
  account: string,
  program: string,
) {
  if (value === null) return null;
  if (value.owner !== program || value.data?.[1] !== 'base64') {
    throw new Error('Phoenix account could not be verified.');
  }
  const trader = decodeTrader(base64.decode(value.data[0]));
  if (trader.authority !== account || trader.traderPdaIndex !== 0 || trader.traderSubaccountIndex !== 0) {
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
