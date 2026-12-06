import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { EmptyState } from '@/components/feedback/EmptyState';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { AppScreen } from '@/components/layout/AppScreen';
import { StatusRowSkeleton } from '@/components/ui/StatusRow';
import { readAppConfig } from '@/config/appConfig';
import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { PhoenixPortfolioContent } from '@/features/portfolio/components/PhoenixPortfolioContent';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { TAB_BAR_CLEARANCE } from '@/navigation/tabs/TabBar';
import { layout, spacing } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

export function PortfolioScreen() {
  const router = useRouter();
  const config = readAppConfig();
  const mainWallet = useWalletProvisioning();
  const session = useTradingSession();
  const portfolio = usePhoenixPortfolio(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    session.status === 'ready' ? session.mainWalletAddress : null,
  );
  const legacy = usePhoenixPortfolio(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    session.status === 'ready' ? session.address : null,
  );
  const walletBalances = useWalletBalances({
    tradingAddress: session.status === 'ready' ? session.address : null,
    mainAddress: mainWallet.embeddedWalletAddress,
    signer: session.status === 'ready' ? session.signer : null,
    watchMainWallet: true,
  });

  if (!config.ok) {
    return <PortfolioState title="Configuration required" message="The mainnet wallet configuration is invalid." />;
  }

  if (session.status === 'waiting-for-wallet') {
    if (mainWallet.status !== 'error' && mainWallet.status !== 'needs-recovery') {
      return <LoadingState label="Restoring portfolio access" />;
    }
    return (
      <PortfolioState
        action={{ label: 'Restore access', onPress: () => void mainWallet.retry() }}
        message="Restore access to view balances and transfer funds."
        title="Portfolio unavailable"
      />
    );
  }

  if (session.status === 'inactive') {
    return (
      <PortfolioState
        action={{ label: 'Finish setup', onPress: () => void session.activate() }}
        message="Finish setup to view positions and account activity."
        title="Trading setup"
      />
    );
  }

  if (
    session.status === 'restoring' ||
    session.status === 'activating'
  ) {
    return <LoadingState label="Preparing portfolio" />;
  }

  if (session.status !== 'ready') {
    const recoveryRequired = session.status === 'recovery-required';
    return (
      <PortfolioState
        action={recoveryRequired
          ? { label: 'Review recovery', onPress: () => router.navigate('/account') }
          : { label: 'Retry setup', onPress: session.retryRestore }}
        message={recoveryRequired
          ? 'Verify your account to restore access to the saved trading identity.'
          : 'Retry setup to restore portfolio access.'}
        title={recoveryRequired ? 'Account recovery required' : 'Setup paused'}
      />
    );
  }

  if (session.address === null || session.signer === null) {
    return <LoadingState label="Restoring portfolio access" />;
  }

  return (
    <PhoenixPortfolioContent
      balances={walletBalances.balances}
      onPhoenixRefresh={portfolio.refresh}
      onLegacyRefresh={legacy.refresh}
      snapshot={portfolio.snapshot}
      legacySnapshot={legacy.snapshot}
    />
  );
}

function PortfolioState({
  title,
  message,
  action,
}: {
  readonly title: string;
  readonly message: string;
  readonly action?: { readonly label: string; readonly onPress: () => void } | undefined;
}) {
  return (
    <AppScreen>
      <View style={styles.stateContainer}>
        <EmptyState {...(action === undefined ? {} : { action })} message={message} title={title} />
      </View>
    </AppScreen>
  );
}

/**
 * Widths for the summary placeholder. Deliberately uneven, because six identical bars
 * read as a table that failed to load rather than as figures on their way.
 */
const SUMMARY_ROWS: readonly (readonly [number, number])[] = [
  [104, 86],
  [96, 78],
  [128, 82],
];

/**
 * Stands in for `PhoenixPortfolioContent`'s header and summary at the same type
 * sizes and gaps, so the real figures land without moving anything.
 *
 * No spinner: a wheel says only "wait", while the shape of the screen that is coming
 * says what is being waited for — and this screen already knows that shape.
 */
function LoadingState({ label }: { readonly label: string }) {
  return (
    <AppScreen>
      <View
        accessibilityLabel={label}
        accessibilityRole="progressbar"
        style={styles.stateContainer}
      >
        <View style={styles.loadingHeader}>
          <SkeletonText role="title" width={148} />
          <SkeletonText role="bodyCompact" width={196} />
        </View>
        <View style={styles.loadingSummary}>
          {SUMMARY_ROWS.map(([labelWidth, valueWidth]) => (
            <StatusRowSkeleton
              key={labelWidth}
              labelWidth={labelWidth}
              valueWidth={valueWidth}
            />
          ))}
        </View>
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  stateContainer: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
    // The floating tab bar draws over this screen, so the last row buys its own room.
    paddingBottom: TAB_BAR_CLEARANCE,
  },
  // Mirrors PhoenixPortfolioContent's own header and summary spacing exactly.
  loadingHeader: { paddingBottom: spacing.lg },
  loadingSummary: { gap: spacing.md },
});
