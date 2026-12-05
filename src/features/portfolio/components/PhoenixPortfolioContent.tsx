import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { ActionButton } from '@/components/ui/ActionButton';
import { readAppConfig } from '@/config/appConfig';
import { parseAmount } from '@/domain/money/amount';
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
import { usePendingPhoenixRelease } from '@/features/portfolio/hooks/usePendingPhoenixRelease';
import {
  cancelPhoenixOrder,
  PhoenixCommandPendingError,
} from '@/integrations/perps/phoenix/phoenixOrder';
import { phoenixOrderKey } from '@/integrations/perps/phoenix/phoenixOrderReconciliation';
import type {
  PhoenixOpenOrder,
  PhoenixPortfolioSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolio';
import { TAB_BAR_CLEARANCE } from '@/navigation/tabs/TabBar';
import { openActionCard } from '@/storage/actionCard';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { colors, interfaceType, layout, spacing } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';


type Props = {
  readonly balances: WalletBalances | null;
  readonly onPhoenixRefresh: () => void;
  readonly snapshot: PhoenixPortfolioSnapshot | null;
  readonly legacySnapshot: PhoenixPortfolioSnapshot | null;
  readonly onLegacyRefresh: () => void;
};

export function PhoenixPortfolioContent({
  balances,
  onPhoenixRefresh,
  onLegacyRefresh,
  snapshot,
  legacySnapshot,
}: Props) {
  const config = readAppConfig();
  const session = useTradingSession();
  const positionCount = (snapshot?.positions.length ?? 0) + (legacySnapshot?.positions.length ?? 0);
  const pendingRelease = usePendingPhoenixRelease(session.mainWalletAddress);
  const pendingLegacyRelease = usePendingPhoenixRelease(session.address);
  const legacyWallet = balances?.tradingWallet;
  const showReturn = pendingRelease || hasWithdrawableCollateral(snapshot);
  const showLegacyReturn = pendingLegacyRelease || hasWithdrawableCollateral(legacySnapshot) ||
    (legacyWallet?.solLamports ?? 0n) > 0n || legacyWallet?.holdings.some((token) => token.baseUnits > 0n) === true;
  const hasLegacy = legacySnapshot?.initialized === true || showLegacyReturn;
  const [legacyActivity, setLegacyActivity] = useState(false);
  const [fundsRequest, setFundsRequest] = useState<FundsRequest | null>(null);
  const [section, setSection] = useState<PortfolioSection>('activity');
  // Consume each incoming card request once, even if the route param outlives this focus.
  const { funds, at } = useLocalSearchParams<{ funds?: string; at?: string }>();
  const consumedFunds = useRef<string | null>(null);

  useEffect(() => {
    if (funds === undefined) return;
    const key = `${funds}:${at ?? ''}`;
    if (consumedFunds.current === key) return;
    consumedFunds.current = key;
    if (funds === 'receive' || funds === 'deposit') openActionCard('receive');
    else if (funds === 'swap' || funds === 'withdraw') openActionCard(funds);
  }, [at, funds]);

  const cancel = (order: PhoenixOpenOrder, legacy: boolean) => Alert.alert(
    `Cancel ${order.symbol} order?`,
    `${order.side === 'bid' ? 'Buy' : 'Sell'} ${order.initialAmount} at ${order.price}. Network fee up to ${PHOENIX_NETWORK_FEE_CAP_TEXT}.`,
    [
      { text: 'Keep order', style: 'cancel' },
      {
        text: 'Confirm and sign',
        style: 'destructive',
        onPress: () => {
          const account = legacy ? session.address : session.mainWalletAddress;
          if (!config.ok || account === null || session.mainWalletAddress === null || session.signer === null) return;
          const scopeToken = captureInAppNotificationScope();
          void cancelPhoenixOrder({
            account,
            apiOrigin: config.value.perps.phoenixApiOrigin,
            clientOrderId: order.clientOrderId,
            feePayer: session.mainWalletAddress,
            publicSigner: legacy ? session.feePayerSigner : session.phoenixSigner,
            orderId: order.orderId,
            signer: session.signer,
            symbol: order.symbol,
          }).then((result) => {
            (legacy ? onLegacyRefresh : onPhoenixRefresh)();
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

  const positionsFor = (venue: PhoenixPortfolioSnapshot | null, legacy: boolean) => {
    if (venue === null || (venue.positions.length === 0 && venue.orders.length === 0)) return null;
    return (
      <View style={styles.open}>
        {legacy ? <Text accessibilityRole="header" style={styles.heading}>Previous trading account</Text> : null}
        <OpenPositions
          apiOrigin={config.ok ? config.value.perps.phoenixApiOrigin : ''}
          assetOrigin={config.ok ? config.value.perps.phoenixAssetOrigin : ''}
          enabled={section === 'positions'}
          legacy={legacy}
          onClosed={legacy ? onLegacyRefresh : onPhoenixRefresh}
          positions={venue.positions}
          wsOrigin={config.ok ? config.value.perps.phoenixWsOrigin : ''}
        />
        {venue.orders.length === 0 ? null : (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.heading}>Open orders</Text>
            {venue.orders.map((order) => (
              <OrderCard key={phoenixOrderKey(order)} onCancel={() => cancel(order, legacy)} order={order} />
            ))}
          </View>
        )}
      </View>
    );
  };

  return (
    <AppScreen contentContainerStyle={styles.container}>
      <Text accessibilityRole="header" style={styles.title}>Portfolio</Text>

      <PortfolioSummaryCard
        balances={balances}
        onViewAssets={() => setFundsRequest({ mode: 'assets' })}
        portfolio={snapshot}
        legacyPortfolio={legacySnapshot}
      />
      {showReturn || showLegacyReturn ? (
        <View style={styles.returnActions}>
          {showReturn ? (
            <ActionButton
              accessibilityHint="Opens your Phoenix collateral release"
              label="Return to wallet"
              labelStyle={interfaceType.control}
              onPress={() => openActionCard('return-collateral')}
              style={styles.returnAction}
              tone="neutral"
            />
          ) : null}
          {showLegacyReturn ? (
            <ActionButton
              label="Return previous funds"
              labelStyle={interfaceType.control}
              onPress={() => openActionCard('return-legacy')}
              style={styles.returnAction}
              tone="neutral"
            />
          ) : null}
        </View>
      ) : null}

      <PortfolioSections
        activity={(
          <View style={styles.section}>
            {hasLegacy ? <ActionButton label={legacyActivity ? 'Current activity' : 'Previous trading activity'}
              onPress={() => setLegacyActivity((value) => !value)} tone="neutral" /> : null}
            <GlobalActivityTracker
              account={(legacyActivity ? session.address : session.mainWalletAddress) ?? ''}
              apiOrigin={config.ok ? config.value.perps.phoenixApiOrigin : ''}
              generation={session.generation}
              phoenixProgramId={config.ok ? config.value.perps.phoenixProgramId : ''}
              paused={fundsRequest !== null || balances === null}
              mainAccount={session.mainWalletAddress}
              previousWallet={session.address ?? ''}
              rpcUrl={config.ok ? config.value.api.rpcUrl : ''}
              signer={session.signer}
              usdcMint={config.ok ? config.value.perps.usdcMint : ''}
              usdtMint={config.ok ? config.value.perps.usdtMint : ''}
            />
          </View>
        )}
        onSectionChange={setSection}
        positionCount={positionCount}
        positions={positionCount === 0 && !snapshot?.orders.length && !legacySnapshot?.orders.length ? null : (
          <View style={styles.open}>
            {positionsFor(snapshot, false)}
            {positionsFor(legacySnapshot, true)}
          </View>
        )}
        section={section}
      />

      <FundsSheet
        balances={balances}
        onClose={() => setFundsRequest(null)}
        legacySnapshot={legacySnapshot}
        request={fundsRequest}
        snapshot={snapshot}
      />
    </AppScreen>
  );
}

function hasWithdrawableCollateral(snapshot: PhoenixPortfolioSnapshot | null): boolean {
  if (snapshot === null) return false;
  try {
    return parseAmount(snapshot.availableToWithdraw, 6).baseUnits > 0n;
  } catch {
    return false;
  }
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
  returnActions: { gap: spacing.xs },
  returnAction: { minHeight: layout.minTouchTarget },
  open: { gap: spacing.lg },
  section: { gap: spacing.sm },
  heading: { ...interfaceType.headline, color: colors.textPrimary },
});
