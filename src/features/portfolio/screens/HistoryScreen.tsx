import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { DIGEST_WINDOW_MS } from '@/integrations/solana/portfolioDigestProtocol';
import { privateIdentifier } from '@/storage/privateIdentifier';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { dp } from '@/theme/density';

const BACK_SIZE = dp(40);
/** Rows draw by now even if the navigator never reports the push landing (reduced motion, Android). */
const ROWS_FALLBACK_MS = 360;

/**
 * Everything that has happened to the account, on its own screen: sends, receives, swaps, deposits,
 * trades, with the activity list's own search and filters. The trading account's own plumbing is left
 * out (see `mergeActivity`). Portfolio shows what is held now and links here. A previous trading account's history is one switch away when there is one.
 */
export function HistoryScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ filter?: string; from?: string; to?: string }>();
  const from = Number(params.from);
  const to = Number(params.to);
  const window = useMemo(() => Number.isSafeInteger(from) && Number.isSafeInteger(to) &&
    from > 0 && to > from && to - from <= DIGEST_WINDOW_MS ? { from, to } : undefined, [from, to]);
  // The list's rows are drawn once the push has landed, not during it: building a screenful of rows
  // while the screen is zooming in is what cost frames. The header and placeholders draw at once.
  const [rowsReady, setRowsReady] = useState(false);
  useEffect(() => {
    const fallback = setTimeout(() => setRowsReady(true), ROWS_FALLBACK_MS);
    // The native stack's push-landed event; the generic navigation type does not list it.
    const unsubscribe = navigation.addListener('transitionEnd' as 'focus', () => setRowsReady(true));
    return () => {
      clearTimeout(fallback);
      unsubscribe();
    };
  }, [navigation]);
  const config = readAppConfig();
  const session = useTradingSession();
  const [account, setAccount] = useState<'current' | 'previous'>('current');
  const [opened, setOpened] = useState<{ readonly item: ActivityItem; readonly scope: string } | null>(null);
  const previous = usePhoenixPortfolio(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    session.status === 'ready' ? session.address : null,
  );
  const hasPrevious = session.address !== session.mainWalletAddress && previous.snapshot?.initialized === true;
  const selected = hasPrevious ? account : 'current';
  const owner = selected === 'previous' ? session.address : session.mainWalletAddress;
  const available = owner !== null && session.status === 'ready' && config.ok;
  const historyScope = useMemo(() => privateIdentifier(
    'history-screen',
    `${session.mainWalletAddress ?? ''}:${session.address ?? ''}:${session.generation}`,
  ), [session.address, session.generation, session.mainWalletAddress]);
  const detailScope = `${historyScope}:${selected}`;
  const openItem = useCallback((item: ActivityItem) => setOpened({ item, scope: detailScope }), [detailScope]);
  const header = (
    <View style={styles.headerGroup}>
      <View style={styles.header}>
        <PressableScale
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.back()}
          style={styles.back}
        >
          <Svg height={dp(18)} viewBox="0 0 24 24" width={dp(18)}>
            <Path d="M14.5 5 7.5 12l7 7" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} />
          </Svg>
        </PressableScale>
        <Text accessibilityRole="header" style={styles.title}>History</Text>
      </View>
      {hasPrevious ? (
        <SegmentedField
          label="Account"
          onSelect={(next) => {
            setOpened(null);
            setAccount(next);
          }}
          options={[{ id: 'current', label: 'Current' }, { id: 'previous', label: 'Previous' }]}
          selected={selected}
        />
      ) : null}
    </View>
  );

  return (
    // The details card floats over the whole screen, so it sits beside the scroller, not inside it.
    <View style={styles.screen}>
      <AppScreen contentContainerStyle={styles.container} scroll={!available}>
        {available ? (
          <GlobalActivityTracker
            account={owner}
            apiOrigin={config.value.perps.phoenixApiOrigin}
            header={header}
            initialFilter={params.filter === 'trade' ? 'trade' : 'all'}
            key={historyScope}
            onOpenItem={openItem}
            mainAccount={session.mainWalletAddress}
            phoenixProgramId={config.value.perps.phoenixProgramId}
            previousWallet={session.address ?? ''}
            rowsReady={rowsReady}
            rpcUrl={config.value.api.rpcUrl}
            signer={session.signer}
            usdcMint={config.value.perps.usdcMint}
            usdtMint={config.value.perps.usdtMint}
            {...(window === undefined ? {} : { window })}
          />
        ) : (
          <>
            {header}
            <Text style={styles.note}>History appears once your account is ready.</Text>
          </>
        )}
      </AppScreen>
      <ActivityDetailsCard item={available && opened?.scope === detailScope ? opened.item : null} onClose={() => setOpened(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  headerGroup: { gap: spacing.md },
  container: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPaddingDense,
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
