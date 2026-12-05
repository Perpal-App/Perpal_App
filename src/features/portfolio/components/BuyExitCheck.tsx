import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { compareGoalWithHistory, formatGoalUsdc, summarizeGoal } from '@/domain/goals/goalPlan';
import { amountFromBaseUnits, formatDetailedUsd } from '@/domain/money/amount';
import { useGoalCheck } from '@/features/goal-check/public';
import type { useBuyExitCheck } from '@/features/portfolio/hooks/useBuyExitCheck';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { WalletStablecoinSwapPlan } from '@/integrations/solana/walletStablecoinSwap';
import { showAppToast } from '@/storage/appToast';
import { colors, interfaceType, layout, spacing } from '@/theme/tokens';

export function BuyExitCheck({ swap, data }: {
  readonly swap: WalletStablecoinSwapPlan;
  readonly data: ReturnType<typeof useBuyExitCheck>;
}) {
  const { plan } = useGoalCheck();
  const main = swap.scope === 'main';
  const after = main && plan !== null
    ? summarizeGoal(plan, swap.sourceBalanceBaseUnits, swap.amountBaseUnits) : null;
  const remaining = swap.sourceBalanceBaseUnits - swap.amountBaseUnits;
  const walletLabel = main ? 'Wallet USDC after swap' : 'Trading USDC after swap';
  const goalText = after === null ? `${walletLabel} · ${formatGoalUsdc(remaining)}`
    : after.shortfallBaseUnits > 0n ? `Goal Check · ${formatGoalUsdc(after.shortfallBaseUnits)} short after swap`
    : `Goal Check · ${formatGoalUsdc(after.flexibleBaseUnits)} flexible after swap`;

  const exitText = typeof data.exit === 'bigint'
    ? `Jupiter exit estimate · ${formatGoalUsdc(data.exit)} for the minimum SOL received, before network fees.`
    : data.exit === 'loading' ? 'Getting Jupiter exit estimate…'
    : data.exit === 'expired' ? 'Jupiter exit estimate expired.' : 'Jupiter exit estimate unavailable.';

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>Buy &amp; exit check</Text>
      <Text style={styles.detail}>{goalText}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.detail}>{exitText}</Text>
      <PastMove history={data.history} spendBaseUnits={swap.amountBaseUnits} />
    </View>
  );
}

function PastMove({ history, spendBaseUnits }: {
  readonly history: ReturnType<typeof useBuyExitCheck>['history'];
  readonly spendBaseUnits: bigint;
}) {
  if (typeof history === 'string' || history.worstWeek === null) {
    return (
      <Text accessibilityLiveRegion="polite" style={styles.detail}>
        {history === 'loading' ? 'Loading CoinGecko history…' : 'CoinGecko history example unavailable.'}
      </Text>
    );
  }
  const { start, end } = history.worstWeek;
  const value = compareGoalWithHistory(spendBaseUnits, start.priceUsd, end.priceUsd);
  const estimate = formatDetailedUsd(amountFromBaseUnits(value, 6));
  const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return (
    <>
      <Text accessibilityLiveRegion="polite" style={styles.detail}>
        Worst 7-day SOL drop in 30 days ({date.format(start.atMs)}–{date.format(end.atMs)} UTC). This buy would have been worth about {estimate}, assuming 1 USDC = $1.
      </Text>
      <Pressable
        accessibilityRole="link"
        onPress={() => {
          void Linking.openURL(COINGECKO_ATTRIBUTION_URL).catch(() =>
            showAppToast({ outcome: 'error', message: 'Could not open CoinGecko.' }));
        }}
        style={styles.attributionControl}
      >
        <Text style={styles.attribution}>Data provided by CoinGecko</Text>
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs, paddingVertical: spacing.sm },
  heading: { ...interfaceType.control, color: colors.textPrimary },
  detail: { ...interfaceType.figureCaption, color: colors.textSecondary },
  attributionControl: { minHeight: layout.minTouchTarget, justifyContent: 'center' },
  attribution: { ...interfaceType.caption, color: colors.accentSoft },
});
