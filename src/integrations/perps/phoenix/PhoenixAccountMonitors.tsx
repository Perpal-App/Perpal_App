import { useLayoutEffect } from 'react';

import { readAppConfig } from '@/config/appConfig';
import { clearSolanaWalletActivityCache } from '@/integrations/solana/solanaWalletActivity';
import { setInAppNotificationScope } from '@/storage/inAppNotifications';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { PhoenixAccountLifecycleMonitor } from './PhoenixAccountLifecycleMonitor';
import { disposePhoenixClient } from './phoenixClient';

export function PhoenixAccountMonitors() {
  const session = useTradingSession();
  const config = readAppConfig();
  const main = session.mainWalletAddress;
  const network = config.ok ? config.value.cluster : null;

  useLayoutEffect(() => {
    setInAppNotificationScope(main === null || network === null ? null : { network, ownerAddress: main });
    return () => {
      setInAppNotificationScope(null);
      if (main !== null) disposePhoenixClient();
    };
  }, [main, network]);

  useLayoutEffect(() => clearSolanaWalletActivityCache, [main, network, session.address, session.generation]);

  if (session.status !== 'ready' || main === null) return null;
  return (
    <>
      <PhoenixAccountLifecycleMonitor account={main} />
      {session.address === null || session.address === main ? null : (
        <PhoenixAccountLifecycleMonitor account={session.address} legacy />
      )}
    </>
  );
}
