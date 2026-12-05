import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { compareGoalWithHistory, formatGoalUsdc, summarizeGoal } from '@/domain/goals/goalPlan';
import { amountFromBaseUnits, formatDetailedUsd, formatSignedBpsPercent } from '@/domain/money/amount';
import { useGoalCheck } from '@/features/goal-check/public';
import type { useSwapTokenContext } from '@/features/portfolio/hooks/useSwapTokenContext';
import type { useWalletSwapQuote } from '@/features/portfolio/hooks/useWalletSwapQuote';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { formatSwapAmount } from './walletSwapPresentation';
import { showAppToast } from '@/storage/appToast';
import { colors, interfaceType, layout, spacing } from '@/theme/tokens';

export function BuyExitCheck({ amount, history, exit, compact = false, from, receiveIsMinimum, sourceBalance, to, usdcMint }: {
  readonly amount: bigint | null;
  readonly history: ReturnType<typeof useSwapTokenContext>['history'];
  readonly exit: ReturnType<typeof useWalletSwapQuote>;
  readonly compact?: boolean;
  readonly from: SwapToken;
  readonly receiveIsMinimum: boolean;
  readonly sourceBalance: bigint | null;
  readonly to: SwapToken;
  readonly usdcMint: string;
}) {
  const { plan } = useGoalCheck();
  const paysWithUsdc = from.mint === usdcMint;
  const after = plan !== null && paysWithUsdc && sourceBalance !== null && amount !== null && sourceBalance >= amount
    ? summarizeGoal(plan, sourceBalance, amount) : null;
  const goalText = after === null ? null
    : after.shortfallBaseUnits > 0n ? `Goal Check · ${formatGoalUsdc(after.shortfallBaseUnits)} short after swap`
    : `Goal Check · ${formatGoalUsdc(after.flexibleBaseUnits)} flexible after swap`;

  const exitText = amount === null ? 'Enter an amount for an exit estimate.' : typeof exit === 'bigint'
    ? `Jupiter exit estimate · ${formatSwapAmount(exit, from)} ${from.symbol} for the ${receiveIsMinimum ? 'minimum' : 'estimated'} ${to.symbol} received, before network fees.`
    : exit === 'loading' ? 'Getting Jupiter exit estimate…'
    : exit === null ? 'Waiting for a swap quote…' : 'Jupiter exit estimate unavailable.';

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>Buy &amp; exit check</Text>
      {goalText === null ? null : <Text style={styles.detail}>{goalText}</Text>}
      <Text accessibilityLiveRegion="polite" style={styles.detail}>{exitText}</Text>
      <PastMove compact={compact} history={history} spendBaseUnits={paysWithUsdc ? amount : null} symbol={to.symbol} />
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
    </View>
  );
}

function PastMove({ compact, history, spendBaseUnits, symbol }: {
  readonly compact: boolean;
  readonly history: ReturnType<typeof useSwapTokenContext>['history'];
  readonly spendBaseUnits: bigint | null;
  readonly symbol: string;
}) {
  if (typeof history === 'string' || history.worstWeek === null) {
    return (
      <Text accessibilityLiveRegion="polite" style={styles.detail}>
        {history === 'loading' ? 'Loading CoinGecko history…' : 'No 7-day example available.'}
      </Text>
    );
  }
  const { start, end } = history.worstWeek;
  const from = BigInt(start.priceUsd.replace('.', ''));
  const to = BigInt(end.priceUsd.replace('.', ''));
  const move = formatSignedBpsPercent(Number((to - from) * 10_000n / from));
  if (compact) return <Text style={styles.detail}>Worst 7-day {symbol} move in 30 days · {move}</Text>;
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
