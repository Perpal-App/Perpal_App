import { StyleSheet, Text } from 'react-native';

import { formatCompactTokenPrice, formatSignedBpsPercent, parseAmount } from '@/domain/money/amount';
import type { useSwapTokenContext } from '@/features/portfolio/hooks/useSwapTokenContext';
import { colors, interfaceType } from '@/theme/tokens';

export function SwapTokenContextLine({ context }: { readonly context: ReturnType<typeof useSwapTokenContext> }) {
  const { history, market } = context;
  const price = typeof market === 'string' ? null : formatUsd(market.priceUsd);
  const move = typeof history === 'string' ? null : historyChange(history.start.priceUsd, history.end.priceUsd);
  const facts = [price, move === null ? null : `${move} in 30d`].filter((value) => value !== null);
  const label = facts.length > 0 ? `CoinGecko · ${facts.join(' · ')}`
    : market === 'loading' || history === 'loading' ? 'Loading CoinGecko…' : 'CoinGecko data unavailable';

  return <Text accessibilityLiveRegion="polite" style={styles.note}>{label}</Text>;
}

function formatUsd(value: string | null): string | null {
  if (value === null || !/^\d{1,16}(?:\.\d{1,64})?$/u.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const price = parseAmount(`${whole}.${fraction.slice(0, 18)}`, 18);
  if (price.baseUnits === 0n) return /[1-9]/u.test(value) ? '<$0.000000000000000001' : null;
  return formatCompactTokenPrice(price);
}

function historyChange(startValue: string, endValue: string): string | null {
  const start = parseAmount(startValue, 8).baseUnits;
  const end = parseAmount(endValue, 8).baseUnits;
  const basisPoints = start > 0n ? Number((end - start) * 10_000n / start) : null;
  return basisPoints === null || !Number.isSafeInteger(basisPoints) ? null : formatSignedBpsPercent(basisPoints);
}

const styles = StyleSheet.create({
  note: {
    ...interfaceType.figureCaption,
    minHeight: interfaceType.figureCaption.lineHeight,
    color: colors.textSecondary,
  },
});
