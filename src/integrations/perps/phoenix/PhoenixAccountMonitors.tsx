import { usePathname } from 'expo-router';
import { useEffect, useLayoutEffect, useState } from 'react';

import { readAppConfig } from '@/config/appConfig';
import { clearSolanaWalletActivityCache } from '@/integrations/solana/solanaWalletActivity';
import { setInAppNotificationScope } from '@/storage/inAppNotifications';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { PhoenixAccountLifecycleMonitor } from './PhoenixAccountLifecycleMonitor';
import { disposePhoenixClient } from './phoenixClient';

export function PhoenixAccountMonitors() {
  const session = useTradingSession();
  const pathname = usePathname();
  const config = readAppConfig();
  const main = session.mainWalletAddress;
  const network = config.ok ? config.value.cluster : null;
  const inApp = pathname !== '/' && pathname !== '/access';
  const canMonitor = inApp && session.status === 'ready' && main !== null;
  const [monitoring, setMonitoring] = useState(false);

  useLayoutEffect(() => {
    setInAppNotificationScope(main === null || network === null ? null : { network, ownerAddress: main });
    return () => {
      setInAppNotificationScope(null);
      if (main !== null) disposePhoenixClient();
    };
  }, [main, network]);

  useLayoutEffect(() => clearSolanaWalletActivityCache, [main, network, session.address, session.generation]);

  // Defer checkpoint reads and backfill while the success card is still on screen.
  useEffect(() => {
    if (!canMonitor) {
      setMonitoring(false);
      return;
    }
    const idle = requestIdleCallback(() => setMonitoring(true), { timeout: 500 });
    return () => cancelIdleCallback(idle);
  }, [canMonitor]);

  if (!canMonitor || !monitoring) return null;
  return (
    <>
      <PhoenixAccountLifecycleMonitor account={main} />
      {session.address === null || session.address === main ? null : (
        <PhoenixAccountLifecycleMonitor account={session.address} legacy />
      )}
    </>
  );
}
