import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AppScreen } from '@/components/layout/AppScreen';
import { PressableScale } from '@/components/ui/PressableScale';
import { SegmentedField } from '@/features/portfolio/components/cardForm/SegmentedField';
import { readAppConfig } from '@/config/appConfig';
import { ActivityDetailsCard } from '@/features/portfolio/components/ActivityDetailsCard';
import type { ActivityItem } from '@/features/portfolio/components/activityItems';
import { GlobalActivityTracker } from '@/features/portfolio/components/GlobalActivityTracker';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const BACK_SIZE = 40;

/**
 * Everything that has happened to the account, on its own screen: sends, receives, swaps, deposits,
 * trades, with the activity list's own search and filters. Portfolio shows what is held now and
 * links here. A previous trading account's history is one switch away when there is one.
 */
export function HistoryScreen() {
  const router = useRouter();
  const config = readAppConfig();
  const session = useTradingSession();
  const [account, setAccount] = useState<'current' | 'previous'>('current');
  const [opened, setOpened] = useState<ActivityItem | null>(null);
  const previous = usePhoenixPortfolio(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    session.status === 'ready' ? session.address : null,
  );
  const hasPrevious = previous.snapshot?.initialized === true;
  const owner = account === 'previous' ? session.address : session.mainWalletAddress;

  return (
    // The details card floats over the whole screen, so it sits beside the scroller, not inside it.
    <View style={styles.screen}>
      <AppScreen contentContainerStyle={styles.container}>
        <View style={styles.header}>
          <PressableScale
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.back()}
            style={styles.back}
          >
            <Svg height={18} viewBox="0 0 24 24" width={18}>
              <Path d="M14.5 5 7.5 12l7 7" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} />
            </Svg>
          </PressableScale>
          <Text accessibilityRole="header" style={styles.title}>History</Text>
        </View>
        {hasPrevious ? (
          <SegmentedField
            label="Account"
            onSelect={setAccount}
            options={[{ id: 'current', label: 'Current' }, { id: 'previous', label: 'Previous' }]}
            selected={account}
          />
        ) : null}
        {owner === null || session.status !== 'ready' ? (
          <Text style={styles.note}>History appears once your account is ready.</Text>
        ) : (
          <GlobalActivityTracker
            account={owner}
            apiOrigin={config.ok ? config.value.perps.phoenixApiOrigin : ''}
            generation={session.generation}
            onOpenItem={setOpened}
            mainAccount={session.mainWalletAddress}
            paused={false}
            phoenixProgramId={config.ok ? config.value.perps.phoenixProgramId : ''}
            previousWallet={session.address ?? ''}
            rpcUrl={config.ok ? config.value.api.rpcUrl : ''}
            signer={session.signer}
            usdcMint={config.ok ? config.value.perps.usdcMint : ''}
            usdtMint={config.ok ? config.value.perps.usdtMint : ''}
          />
        )}
      </AppScreen>
      <ActivityDetailsCard item={opened} onClose={() => setOpened(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  container: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  back: {
    width: BACK_SIZE,
    height: BACK_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  title: { ...typography.cardHeading, color: colors.textPrimary, includeFontPadding: false },
  note: { ...typography.bodyCompact, color: colors.textSecondary, textAlign: 'center', paddingVertical: spacing.xl },
});
