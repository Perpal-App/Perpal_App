import { useEffect } from 'react';
import { AppState } from 'react-native';

import {
  flushClientTelemetry,
  setClientTelemetrySigner,
} from '@/integrations/observability/clientTelemetry';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/** Connects redacted telemetry to the active gateway credential. */
export function ClientTelemetryBridge() {
  const session = useTradingSession();

  useEffect(() => {
    const signer = session.status === 'ready' ? session.signer : null;
    if (signer === null) return;
    const idle = requestIdleCallback(() => setClientTelemetrySigner(signer), { timeout: 500 });
    return () => {
      cancelIdleCallback(idle);
      setClientTelemetrySigner(null);
    };
  }, [session.signer, session.status]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void flushClientTelemetry();
    });
    return () => subscription.remove();
  }, []);

  return null;
}
