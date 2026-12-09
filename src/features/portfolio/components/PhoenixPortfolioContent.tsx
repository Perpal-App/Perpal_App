import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { riseEntering } from '@/components/motion/riseEntering';
import { CARD_RESIZE } from '@/components/ui/ActionCard';
import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { AppScreen } from '@/components/layout/AppScreen';
import { PressableScale } from '@/components/ui/PressableScale';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { readAppConfig } from '@/config/appConfig';
import { parseAmount } from '@/domain/money/amount';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { AssetList } from '@/features/portfolio/components/AssetList';
import { OpenPositions } from '@/features/portfolio/components/OpenPositions';
import { OrderCard } from '@/features/portfolio/components/PortfolioCards';
import {
  PortfolioSections,
  type PortfolioSection,
} from '@/features/portfolio/components/PortfolioSections';
import { PortfolioSummaryCard } from '@/features/portfolio/components/PortfolioSummaryCard';
import { usePendingPhoenixRelease } from '@/features/portfolio/hooks/usePendingPhoenixRelease';
import { useReturnPhoenixCollateral } from '@/features/portfolio/hooks/useReturnPhoenixCollateral';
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
import { showAppProgressToast, showAppToast } from '@/storage/appToast';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { resumePhoenixCollateralWithdrawalToWallet } from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { colors, interfaceType, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { dp } from '@/theme/density';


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
  const hasLegacyAccount = session.address !== null && session.address !== session.mainWalletAddress;
  const positionCount = (snapshot?.positions.length ?? 0) + (legacySnapshot?.positions.length ?? 0);
  const pendingRelease = usePendingPhoenixRelease(session.mainWalletAddress);
  const pendingLegacyRelease = usePendingPhoenixRelease(session.address);
  const legacyWallet = balances?.tradingWallet;
  useResumeSavedReturn(pendingRelease, onPhoenixRefresh);
  const transferCollateral = useReturnPhoenixCollateral(onPhoenixRefresh);
  const showLegacyReturn = pendingLegacyRelease || hasWithdrawableCollateral(legacySnapshot) ||
    (legacyWallet?.solLamports ?? 0n) > 0n || legacyWallet?.holdings.some((token) => token.baseUnits > 0n) === true;
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const [section, setSection] = useState<PortfolioSection>('assets');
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
          const signer = legacy ? session.previousWalletSigner : session.signer;
          if (!config.ok || account === null || session.mainWalletAddress === null || signer === null) return;
          const scopeToken = captureInAppNotificationScope();
          const stopCancelling = showAppProgressToast(`Cancelling ${order.symbol} order…`);
          void cancelPhoenixOrder({
            account,
            apiOrigin: config.value.perps.phoenixApiOrigin,
            clientOrderId: order.clientOrderId,
            feePayer: session.mainWalletAddress,
            publicSigner: legacy ? session.feePayerSigner : session.phoenixSigner,
            orderId: order.orderId,
            signer,
            symbol: order.symbol,
          }).then((result) => {
            stopCancelling();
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
              toast: result.status === 'cancelled' ? `${order.symbol} order cancelled`
                : result.status === 'pending' ? 'Cancel confirming…'
                  : result.status === 'not_cancelled' ? 'Order still open' : 'Order already closed',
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
                  ? 'The cancellation may have landed. Do not submit it again.'
                  : result.status === 'not_cancelled'
                    ? `${order.symbol} order remains open. Refresh and retry the cancellation.`
                    : `${order.symbol} order is already ${result.orderStatus?.replace('_', ' ')}.`,
            });
          }).catch((cause) => {
            stopCancelling();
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
              toast: cause instanceof PhoenixCommandPendingError ? 'Cancel confirming…' : 'Cancel failed',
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
      {/* Arrives as the profile does: header, card and sections rise in a short stagger, started
          natively as they mount. Everything after glides on the card curve when something above it
          comes or goes (the return actions, a resized list). */}
      <Animated.View {...(reduceMotion ? {} : { entering: riseEntering(0) })} style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Portfolio</Text>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name="pie" size={TITLE_ICON} />
        </View>
        <View style={styles.headerSpacer} />
        {/* History has its own screen; this is the way to it. */}
        <PressableScale
          accessibilityHint="Opens every send, deposit, swap, and trade"
          accessibilityLabel="History"
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => router.push('/history')}
          style={styles.historyChip}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon3D name="clock" size={HISTORY_ICON} />
          </View>
          <Text style={styles.historyLabel}>History</Text>
        </PressableScale>
      </Animated.View>
      <Animated.View {...(reduceMotion ? {} : { entering: riseEntering(motion.rise.stagger) })}>
        <PortfolioSummaryCard
          balances={balances}
          portfolio={snapshot}
          legacyPortfolio={hasLegacyAccount ? legacySnapshot : undefined}
          onTransfer={transferCollateral}
          transferPending={pendingRelease}
        />
      </Animated.View>
      {showLegacyReturn ? (
        <Animated.View {...(reduceMotion ? {} : { entering: FADE_IN, exiting: FADE_OUT, layout: CARD_RESIZE })} style={styles.returnActions}>
          <ChunkyButton
            label="Return previous funds"
            onPress={() => openActionCard('return-legacy')}
            size="compact"
            variant="neutral"
          />
        </Animated.View>
      ) : null}
      <Animated.View {...(reduceMotion ? {} : { entering: riseEntering(motion.rise.stagger * 2), layout: CARD_RESIZE })} style={styles.sections}>
      <PortfolioSections
        assets={<AssetList balances={balances} legacySnapshot={legacySnapshot}
          transferPending={pendingRelease} snapshot={snapshot} />}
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
      </Animated.View>
    </AppScreen>
  );
}

/**
 * A return to the wallet that was signed but interrupted (the app closed while it landed) is checked again
 * on its own: this only reads the saved transaction's outcome and never signs another.
 */
function useResumeSavedReturn(pending: boolean, onSettled: () => void) {
  const config = readAppConfig();
  const session = useTradingSession();
  const account = session.mainWalletAddress;
  const signer = session.signer;
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const mint = config.ok ? config.value.perps.usdcMint : '';
  const rpcUrl = config.ok ? config.value.api.rpcUrl : '';
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => {
    if (!pending || account === null || signer === null || apiOrigin.length === 0) return;
    const abort = new AbortController();
    const deadline = performance.now() + 90_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        await resumePhoenixCollateralWithdrawalToWallet({ account, apiOrigin, mint, rpcUrl, signal: abort.signal, signer });
        if (abort.signal.aborted) return;
        showAppToast({ outcome: 'success', message: 'USDC transferred to Main wallet' });
        requestWalletBalanceRefresh(account);
        settled.current();
      } catch {
        if (!abort.signal.aborted && performance.now() < deadline) timer = setTimeout(() => void poll(), 2_000);
      }
    };
    void poll();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [account, apiOrigin, mint, pending, rpcUrl, signer]);
}

function hasWithdrawableCollateral(snapshot: PhoenixPortfolioSnapshot | null): boolean {
  if (snapshot === null) return false;
  try {
    return parseAmount(snapshot.availableToWithdraw, 6).baseUnits > 0n;
  } catch {
    return false;
  }
}

const TITLE_ICON = dp(28);
const HISTORY_ICON = dp(22);

const FADE_IN = FadeIn.duration(motion.valueFadeMs);
const FADE_OUT = FadeOut.duration(motion.swapCheck.exitMs);

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPaddingDense,
    paddingTop: spacing.sm,
    paddingBottom: TAB_BAR_CLEARANCE,
    gap: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  headerSpacer: { flex: 1 },
  // The same title treatment as Markets: the brand face, with the tab's 3D mark beside it.
  title: { ...typography.cardHeading, flexShrink: 1, color: colors.textPrimary, includeFontPadding: false },
  // A white key on its grey lip, flat on the page (no shadow), the clock and a dark label (16.86:1).
  historyChip: {
    height: dp(44),
    borderBottomWidth: 3,
    borderBottomColor: light.neutralLip,
    minWidth: dp(120),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingLeft: spacing.sm,
    paddingRight: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  historyLabel: { ...typography.label, color: colors.textPrimary },
  returnActions: { gap: spacing.xs },
  open: { gap: spacing.md },
  sections: { flexGrow: 1 },
  section: { gap: spacing.sm },
  heading: { ...interfaceType.headline, color: colors.textPrimary },
});
