import { flight, type Authority, type ExchangeKeys } from '@ellipsis-labs/rise';

import type { PhoenixFlightConfig } from './phoenixFlightProtocol';

export function buildFlightOnboardingInstruction(
  config: PhoenixFlightConfig,
  owner: string,
  keys: ExchangeKeys,
) {
  return flight.buildOnboardTraderIx({
    builderAuthority: config.builderAuthority as Authority,
    onboarderSigner: config.onboarderAddress as Authority,
    payer: owner as Authority,
    traderWallet: owner as Authority,
    riskAuthority: keys.currentAuthorities.riskAuthority as Authority,
    marketAuthority: keys.currentAuthorities.marketAuthority as Authority,
    globalTraderIndex: keys.globalTraderIndex as Parameters<typeof flight.buildOnboardTraderIx>[0]['globalTraderIndex'],
    activeTraderBuffer: keys.activeTraderBuffer as Parameters<typeof flight.buildOnboardTraderIx>[0]['activeTraderBuffer'],
    maxPositions: 32,
    traderPreferenceBits: 0,
  });
}
