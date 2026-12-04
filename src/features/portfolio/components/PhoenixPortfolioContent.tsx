import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { readAppConfig } from '@/config/appConfig';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { FundsSheet, type FundsRequest } from '@/features/portfolio/components/FundsSheet';
import { GlobalActivityTracker } from '@/features/portfolio/components/GlobalActivityTracker';
import { OpenPositions } from '@/features/portfolio/components/OpenPositions';
import { OrderCard } from '@/features/portfolio/components/PortfolioCards';
import {
  PortfolioSections,
  type PortfolioSection,
} from '@/features/portfolio/components/PortfolioSections';
import { PortfolioSummaryCard } from '@/features/portfolio/components/PortfolioSummaryCard';
import {
  cancelPhoenixOrder,
  PhoenixCommandPendingError,
} from '@/integrations/perps/phoenix/phoenixOrder';
import { phoenixOrderKey } from '@/integrations/perps/phoenix/phoenixOrderReconciliation';
import type {
  PhoenixOpenOrder,
  PhoenixPortfolioSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolio';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { TAB_BAR_CLEARANCE } from '@/navigation/tabs/TabBar';
import { openActionCard } from '@/storage/actionCard';
import { colors, interfaceType, layout, spacing } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';


type Props = {
  readonly balances: WalletBalances | null;
  readonly onBalancesChanged: () => void;
  readonly onPhoenixRefresh: () => void;
  readonly snapshot: PhoenixPortfolioSnapshot | null;
};

export function PhoenixPortfolioContent({
  balances,
  onBalancesChanged,
  onPhoenixRefresh,
  snapshot,
}: Props) {
  const config = readAppConfig();
  const session = useTradingSession();
  const positions = snapshot?.positions ?? [];
  const orders = snapshot?.orders ?? [];
  const [fundsRequest, setFundsRequest] = useState<FundsRequest | null>(null);
  const [section, setSection] = useState<PortfolioSection>('activity');
  // An intent handed over by another screen. The order ticket sends `funds=deposit` when a trade cannot
  // be collateralised, because the funding flow takes minutes and belongs here rather than inside a
  // ticket. Consumed once per arrival: the ref is what stops a param that outlives the navigation from
  // reopening the sheet every time this tab is focused.
  // The tab bar's quick actions send `funds` as well, with an `at` stamp so the same action chosen
  // twice is two requests.
  const { funds, at } = useLocalSearchParams<{ funds?: string; at?: string }>();
  const consumedFunds = useRef<string | null>(null);

  useEffect(() => {
    if (funds === undefined) return;
    const key = `${funds}:${at ?? ''}`;
    if (consumedFunds.current === key) return;
    consumedFunds.current = key;
    if (funds === 'deposit') setFundsRequest({ mode: 'deposit' });
    else if (funds === 'swap' || funds === 'withdraw') openActionCard(funds);
  }, [at, funds]);

  const hasOrders = orders.length > 0;

  const cancel = (order: PhoenixOpenOrder) => Alert.alert(
    `Cancel ${order.symbol} order?`,
    `${order.side === 'bid' ? 'Buy' : 'Sell'} ${order.initialAmount} at ${order.price}. Network fee up to ${PHOENIX_NETWORK_FEE_CAP_TEXT}.`,
    [
      { text: 'Keep order', style: 'cancel' },
      {
        text: 'Confirm and sign',
        style: 'destructive',
        onPress: () => {
          if (!config.ok || session.address === null || session.mainWalletAddress === null || session.signer === null) return;
          const scopeToken = captureInAppNotificationScope();
          void cancelPhoenixOrder({
            account: session.address,
            apiOrigin: config.value.perps.phoenixApiOrigin,
            clientOrderId: order.clientOrderId,
            feePayer: session.mainWalletAddress,
            publicSigner: session.feePayerSigner,
            orderId: order.orderId,
            signer: session.signer,
            symbol: order.symbol,
          }).then((result) => {
            onPhoenixRefresh();
            publishInAppNotification({
              correlations: [{
                namespace: 'phoenix-order',
                value: order.clientOrderId ?? phoenixOrderKey(order),
              }],
              kind: 'trade',
              outcome: result.status === 'cancelled'
                ? 'success'
                : result.status === 'not_cancelled'
                  ? 'error'
                  : 'info',
              scopeToken,
              status: result.status === 'cancelled'
                ? 'cancelled'
                : result.status === 'pending'
                  ? 'submitted'
                  : result.status === 'not_cancelled'
                    ? 'accepted'
                    : result.orderStatus === 'filled'
                      ? 'filled'
                      : 'failed',
              title: result.status === 'cancelled'
                ? 'Order cancelled'
                : result.status === 'pending'
                  ? 'Cancellation reconciling'
                  : result.status === 'not_cancelled'
                    ? 'Cancellation not confirmed'
                    : 'Order already closed',
              message: result.status === 'cancelled'
                ? `${order.symbol} order was cancelled.`
                : result.status === 'pending'
                  ? 'Phoenix may have received the cancellation. Do not submit it again.'
                  : result.status === 'not_cancelled'
                    ? `${order.symbol} order remains open. Refresh and retry the cancellation.`
                    : `${order.symbol} order is already ${result.orderStatus?.replace('_', ' ')}.`,
            });
          }).catch((cause) => {
            publishInAppNotification({
              correlations: [{
                namespace: 'phoenix-order',
                value: order.clientOrderId ?? phoenixOrderKey(order),
              }],
              kind: 'trade',
              outcome: cause instanceof PhoenixCommandPendingError ? 'info' : 'error',
              scopeToken,
              status: cause instanceof PhoenixCommandPendingError ? 'submitted' : 'failed',
              title: cause instanceof PhoenixCommandPendingError
                ? 'Command still reconciling'
                : 'Cancellation not accepted',
              message: cause instanceof Error ? cause.message : 'Refresh the order before retrying.',
            });
          });
        },
      },
    ],
  );

  return (
    <AppScreen contentContainerStyle={styles.container}>
      <Text accessibilityRole="header" style={styles.title}>Portfolio</Text>

      <PortfolioSummaryCard
        balances={balances}
        onAction={(action) => {
          // Receive, swap, and send open as a card; deposit keeps its funding sheet.
          if (action === 'deposit') setFundsRequest({ mode: 'deposit' });
          else openActionCard(action);
        }}
        onViewAssets={() => setFundsRequest({ mode: 'assets' })}
        portfolio={snapshot}
      />

      <PortfolioSections
        activity={(
          <GlobalActivityTracker
            account={session.address ?? ''}
            apiOrigin={config.ok ? config.value.perps.phoenixApiOrigin : ''}
            generation={session.generation}
            phoenixProgramId={config.ok ? config.value.perps.phoenixProgramId : ''}
            paused={fundsRequest !== null || balances === null}
            mainAccount={session.mainWalletAddress}
            rpcUrl={config.ok ? config.value.api.rpcUrl : ''}
            signer={session.signer}
            usdcMint={config.ok ? config.value.perps.usdcMint : ''}
            usdtMint={config.ok ? config.value.perps.usdtMint : ''}
          />
        )}
        onSectionChange={setSection}
        positionCount={positions.length}
        // What is open now: the positions, then any resting orders under them.
        positions={positions.length === 0 && !hasOrders ? null : (
          <View style={styles.open}>
            <OpenPositions
              apiOrigin={config.ok ? config.value.perps.phoenixApiOrigin : ''}
              assetOrigin={config.ok ? config.value.perps.phoenixAssetOrigin : ''}
              enabled={section === 'positions'}
              onClosed={onPhoenixRefresh}
              positions={positions}
              wsOrigin={config.ok ? config.value.perps.phoenixWsOrigin : ''}
            />
            {hasOrders ? (
              <View style={styles.section}>
                <Text accessibilityRole="header" style={styles.heading}>Open orders</Text>
                {orders.map((order) => (
                  <OrderCard
                    key={`phoenix:${phoenixOrderKey(order)}`}
                    onCancel={() => cancel(order)}
                    order={order}
                  />
                ))}
              </View>
            ) : null}
          </View>
        )}
        section={section}
      />

      <FundsSheet
        balances={balances}
        onBalancesChanged={onBalancesChanged}
        onClose={() => setFundsRequest(null)}
        onPhoenixRefresh={onPhoenixRefresh}
        request={fundsRequest}
        snapshot={snapshot}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
    paddingBottom: TAB_BAR_CLEARANCE,
    gap: spacing.lg,
  },
  // The whole screen is set in the interface face, from this title down, so nothing on it is cut from a
  // different family than what sits beside it.
  title: { ...interfaceType.largeTitle, flexShrink: 1, color: colors.textPrimary },
  open: { gap: spacing.lg },
  section: { gap: spacing.sm },
  heading: { ...interfaceType.headline, color: colors.textPrimary },
});
