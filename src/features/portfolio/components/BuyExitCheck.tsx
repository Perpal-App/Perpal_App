import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { compareGoalWithHistory, formatGoalUsdc, summarizeGoal } from '@/domain/goals/goalPlan';
import { amountFromBaseUnits, formatDetailedUsd, formatSignedBpsPercent } from '@/domain/money/amount';
import { useGoalCheck } from '@/features/goal-check/public';
import type { useBuyExitCheck } from '@/features/portfolio/hooks/useBuyExitCheck';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { formatSwapAmount } from './walletSwapPresentation';
import { showAppToast } from '@/storage/appToast';
import { colors, interfaceType, layout, spacing } from '@/theme/tokens';

export function BuyExitCheck({ amount, data, from, receiveIsMinimum, sourceBalance, to, usdcMint }: {
  readonly amount: bigint;
  readonly data: ReturnType<typeof useBuyExitCheck>;
  readonly from: SwapToken;
  readonly receiveIsMinimum: boolean;
  readonly sourceBalance: bigint | null;
  readonly to: SwapToken;
  readonly usdcMint: string;
}) {
  const { plan } = useGoalCheck();
  const paysWithUsdc = from.mint === usdcMint;
  const after = plan !== null && paysWithUsdc && sourceBalance !== null && sourceBalance >= amount
    ? summarizeGoal(plan, sourceBalance, amount) : null;
  const goalText = after === null ? null
    : after.shortfallBaseUnits > 0n ? `Goal Check · ${formatGoalUsdc(after.shortfallBaseUnits)} short after swap`
    : `Goal Check · ${formatGoalUsdc(after.flexibleBaseUnits)} flexible after swap`;

  const exitText = typeof data.exit === 'bigint'
    ? `Jupiter exit estimate · ${formatSwapAmount(data.exit, from)} ${from.symbol} for the ${receiveIsMinimum ? 'minimum' : 'estimated'} ${to.symbol} received, before network fees.`
    : data.exit === 'loading' ? 'Getting Jupiter exit estimate…'
    : 'Jupiter exit estimate unavailable.';

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>Buy &amp; exit check</Text>
      {goalText === null ? null : <Text style={styles.detail}>{goalText}</Text>}
      <Text accessibilityLiveRegion="polite" style={styles.detail}>{exitText}</Text>
      <PastMove history={data.history} spendBaseUnits={paysWithUsdc ? amount : null} symbol={to.symbol} />
    </View>
  );
}

function PastMove({ history, spendBaseUnits, symbol }: {
  readonly history: ReturnType<typeof useBuyExitCheck>['history'];
  readonly spendBaseUnits: bigint | null;
  readonly symbol: string;
}) {
  if (typeof history === 'string' || history.worstWeek === null) {
    return (
      <Text accessibilityLiveRegion="polite" style={styles.detail}>
        {history === 'loading' ? 'Loading CoinGecko history…' : 'CoinGecko history example unavailable.'}
      </Text>
    );
  }
  const { start, end } = history.worstWeek;
  const from = BigInt(start.priceUsd.replace('.', ''));
  const to = BigInt(end.priceUsd.replace('.', ''));
  const move = formatSignedBpsPercent(Number((to - from) * 10_000n / from));
  const estimate = spendBaseUnits === null ? null : formatDetailedUsd(amountFromBaseUnits(
    compareGoalWithHistory(spendBaseUnits, start.priceUsd, end.priceUsd), 6,
  ));
  const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return (
    <>
      <Text accessibilityLiveRegion="polite" style={styles.detail}>
        Worst 7-day {symbol} move in 30 days was {move} ({date.format(start.atMs)}–{date.format(end.atMs)} UTC).
        {estimate === null ? '' : ` This buy would have been worth about ${estimate}, assuming 1 USDC = $1.`}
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
