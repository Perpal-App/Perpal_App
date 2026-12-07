import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { EmptyState } from '@/components/feedback/EmptyState';
import { AppScreen } from '@/components/layout/AppScreen';
import { readAppConfig } from '@/config/appConfig';
import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { PhoenixPortfolioContent } from '@/features/portfolio/components/PhoenixPortfolioContent';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { PhoenixProtectionHost } from '@/features/trade/public';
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
      return <PortfolioPlaceholder />;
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
    return <PortfolioPlaceholder />;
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
    return <PortfolioPlaceholder />;
  }

  return (
    <PhoenixProtectionHost>
      <PhoenixPortfolioContent
        balances={walletBalances.balances}
        onPhoenixRefresh={portfolio.refresh}
        onLegacyRefresh={legacy.refresh}
        snapshot={portfolio.snapshot}
        legacySnapshot={legacy.snapshot}
      />
    </PhoenixProtectionHost>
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
 * The portfolio while the account is still being restored: the real screen with no data yet, so its
 * own placeholders (the balance's bar, the asset rows' shapes) hold every element exactly where it
 * will be, and the same component carries on when the data lands. Nothing is swapped and nothing
 * moves; figures fade in where their placeholders were.
 */
function PortfolioPlaceholder() {
  return (
    <PhoenixPortfolioContent
      balances={null}
      legacySnapshot={null}
      onLegacyRefresh={NOOP}
      onPhoenixRefresh={NOOP}
      snapshot={null}
    />
  );
}
const NOOP = () => undefined;
const styles = StyleSheet.create({
  stateContainer: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPaddingDense,
    paddingTop: spacing.lg,
    // The floating tab bar draws over this screen, so the last row buys its own room.
    paddingBottom: TAB_BAR_CLEARANCE,
  },
});
