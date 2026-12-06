import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

const LOGO_SIZE = 36;
/** 56 tall: a 36 logo with 10 above and below. The card's 16 padding and a 16 row corner are concentric. */
const ROW_HEIGHT = 56;
const TICK = 18;

export type TokenRowMarket = {
  readonly price: string | null;
  readonly change: string | null;
  readonly up: boolean;
  readonly cap: string | null;
  readonly volume: string | null;
};

export function TokenPickerRow({
  balance,
  logoUrl,
  market = null,
  onPress,
  selected,
  source,
  symbol,
}: {
  /** Already formatted; null when unknown. */
  readonly balance: string | null;
  readonly logoUrl: string | null;
  /** Market figures can accompany a wallet balance. */
  readonly market?: TokenRowMarket | null;
  readonly onPress: () => void;
  readonly selected: boolean;
  /** The token's name, or which wallet holds it. */
  readonly source: string | null;
  readonly symbol: string;
}) {
  return (
    <Pressable
      accessibilityLabel={[
        symbol, source, balance, balance === null ? market?.price : null, balance === null ? market?.change : null,
        market === null ? null : `Market cap ${market.cap ?? 'unavailable'}`,
        market === null ? null : `24-hour volume ${market.volume ?? 'unavailable'}`,
      ].filter(Boolean).join(', ')}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row, market !== null && styles.marketRow, selected && styles.selected, pressed && !selected && styles.pressed,
      ]}
    >
      <TokenLogo size={LOGO_SIZE} url={logoUrl} />
      <View style={styles.content}>
        <View style={styles.identity}>
          <View style={styles.name}>
            <Text style={styles.symbol}>{symbol}</Text>
            {source === null ? null : <Text numberOfLines={1} style={styles.source}>{source}</Text>}
          </View>
          {balance !== null ? <Text style={[styles.figure, styles.trailing]}>{balance}</Text> : market === null ? null : (
            <View style={styles.trailing}>
              {market.price === null ? null : <Text style={styles.figure}>{market.price}</Text>}
              {market.change === null ? null : (
                <Text style={[styles.change, market.up ? styles.up : styles.down]}>{market.change}</Text>
              )}
            </View>
          )}
        </View>
        {market === null ? null : (
          <View style={styles.metrics}>
            <Text style={styles.metric}>MCap {market.cap ?? '—'}</Text>
            <Text style={styles.metric}>Vol 24h {market.volume ?? '—'}</Text>
          </View>
        )}
      </View>
      {selected ? (
        <Svg height={TICK} viewBox="0 0 24 24" width={TICK}>
          <Path d="M5 12.5 10 17.5 19 7" fill="none" stroke={light.caret} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.6} />
        </Svg>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    borderCurve: 'continuous',
  },
  marketRow: { paddingVertical: spacing.xs },
  // State layers over the card surface: selected 12%, pressed 12% (perpal-color-design).
  selected: { backgroundColor: light.tabActiveFill },
  pressed: { backgroundColor: light.tabPressedFill },
  content: { flex: 1, minWidth: 0 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  name: { flex: 1, minWidth: 0, gap: 1 },
  // 16.93:1 on the card.
  symbol: { ...typography.label, color: colors.textPrimary },
  // 7.36:1 on the card, 6.2:1 on the selected layer.
  source: { ...typography.caption, color: colors.textSecondary },
  trailing: { flexShrink: 0, maxWidth: '45%', alignItems: 'flex-end', gap: 1 },
  figure: { ...typography.label, color: colors.textPrimary, fontVariant: ['tabular-nums'], textAlign: 'right' },
  change: { ...typography.caption, fontVariant: ['tabular-nums'] },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, rowGap: spacing.xxs, marginTop: spacing.xxs },
  metric: { ...typography.caption, flexShrink: 1, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  // The price inks: up 4.9:1, down 5.8:1 on the card.
  up: { color: colors.positive },
  down: { color: colors.negative },
});
