import { hide } from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  initialWindowMetrics,
} from 'react-native-safe-area-context';

import { readAppConfig } from '@/config/appConfig';
import { AppToastHost } from '@/components/feedback/AppToastHost';
import { ConfirmQuestionHost } from '@/components/ui/ConfirmQuestion';
import { ConfigErrorScreen } from '@/features/diagnostics/screens/ConfigErrorScreen';
import { GoalCheckProvider } from '@/features/goal-check/public';
import { PrivyBoundary } from '@/integrations/privy/PrivyBoundary';
import { WalletProvisioningProvider } from '@/integrations/privy/useWalletProvisioning';
import { ClientTelemetryBridge } from '@/integrations/observability/ClientTelemetryBridge';
import { PhoenixAccountMonitors } from '@/integrations/perps/phoenix/PhoenixAccountMonitors';
import { AuthNavigationGate } from '@/navigation/AuthNavigationGate';
import { colors } from '@/theme/tokens';
import { TradingSessionProvider } from '@/wallet/trading/TradingSessionProvider';

/**
 * Root shell. The safe-area provider owns device metrics, Privy owns encrypted
 * session persistence. AuthNavigationGate waits for restoration and authorizes every route.
 *
 * Config is checked before anything else mounts. A build missing its cluster,
 * venue, or gateway must not reach auth, because a partially configured app could
 * otherwise dial the wrong network.
 */
export default function RootLayout() {
  const config = readAppConfig();

  return (
    <GestureHandlerRootView onLayout={hide} style={styles.root}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <StatusBar style="dark" />
        {config.ok ? (
          <PrivyBoundary>
            <WalletProvisioningProvider>
              <TradingSessionProvider>
                <ClientTelemetryBridge />
                <PhoenixAccountMonitors />
                <GoalCheckProvider>
                  <AuthNavigationGate />
                </GoalCheckProvider>
                <ConfirmQuestionHost />
                <AppToastHost />
              </TradingSessionProvider>
            </WalletProvisioningProvider>
          </PrivyBoundary>
        ) : (
          <ConfigErrorScreen issues={config.issues} />
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.launchBackdrop },
});
