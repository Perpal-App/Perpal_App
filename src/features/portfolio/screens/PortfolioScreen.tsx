import { useIsFocused } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { EmptyState } from '@/components/feedback/EmptyState';
import { AppScreen } from '@/components/layout/AppScreen';
import { readAppConfig } from '@/config/appConfig';
import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { PhoenixPortfolioContent } from '@/features/portfolio/components/PhoenixPortfolioContent';
import { usePortfolioDigestPreload } from '@/features/portfolio/hooks/usePortfolioDigest';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { PhoenixProtectionHost } from '@/features/trade/public';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { TAB_BAR_CLEARANCE } from '@/navigation/tabs/TabBar';
import { layout, spacing } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

export function PortfolioScreen() {
  const focused = useIsFocused();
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
    mainAddress: mainWallet.address,
    signer: session.status === 'ready' ? session.signer : null,
    watchMainWallet: true,
  });
  usePortfolioDigestPreload(focused && walletBalances.balances !== null);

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

  if (session.status === 'restoring') {
    return <PortfolioPlaceholder />;
  }

  if (session.status === 'error') {
    return (
      <PortfolioState
        action={{ label: 'Retry', onPress: session.retryRestore }}
        message="Retry to load balances and positions."
        title="Portfolio unavailable"
      />
    );
  }

  if (session.mainWalletAddress === null || session.signer === null) {
    return <PortfolioPlaceholder />;
  }

  return (
    <PhoenixProtectionHost>
      <PhoenixPortfolioContent
        balances={walletBalances.balances}
        balancesUpdating={walletBalances.waitingForConfirmedBalance || portfolio.waitingForConfirmedBalance ||
          legacy.waitingForConfirmedBalance}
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
