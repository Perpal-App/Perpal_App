import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

const LOGO_SIZE = 36;
/** 56 tall: a 36 logo with 10 above and below. The card's 16 padding and a 16 row corner are concentric. */
const ROW_HEIGHT = 56;
const TICK = 18;

/** A listed token's price and its 24h move, already formatted. */
export type TokenRowMarket = { readonly price: string; readonly change: string | null; readonly up: boolean };

/**
 * One token in a picker: logo, symbol, and one quiet line under it (the token's name, or which wallet
 * holds it), and on the right either the reader's balance or, for a listed token, its price over its
 * 24h move. Every text is one line and shrinks before it wraps, so rows never change height. The chosen
 * row carries the selected state layer and a tick, so selection never rests on colour alone.
 */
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
  /** For listed tokens: shown in place of a balance. */
  readonly market?: TokenRowMarket | null;
  readonly onPress: () => void;
  readonly selected: boolean;
  /** The token's name, or which wallet holds it. */
  readonly source: string | null;
  readonly symbol: string;
}) {
  return (
    <Pressable
      accessibilityLabel={[symbol, source, balance, market?.price, market?.change].filter(Boolean).join(', ')}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, selected && styles.selected, pressed && !selected && styles.pressed]}
    >
      <TokenLogo size={LOGO_SIZE} url={logoUrl} />
      <View style={styles.name}>
        <Text numberOfLines={1} style={styles.symbol}>{symbol}</Text>
        {source === null ? null : <Text numberOfLines={1} style={styles.source}>{source}</Text>}
      </View>
      {market !== null ? (
        <View style={styles.trailing}>
          <Text numberOfLines={1} style={styles.figure}>{market.price}</Text>
          {market.change === null ? null : (
            <Text numberOfLines={1} style={[styles.change, market.up ? styles.up : styles.down]}>{market.change}</Text>
          )}
        </View>
      ) : balance === null ? null : (
        <Text numberOfLines={1} style={styles.figure}>{balance}</Text>
      )}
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
  // State layers over the card surface: selected 12%, pressed 12% (perpal-color-design).
  selected: { backgroundColor: light.tabActiveFill },
  pressed: { backgroundColor: light.tabPressedFill },
  name: { flex: 1, minWidth: 0, gap: 1 },
  // 16.93:1 on the card.
  symbol: { ...typography.label, color: colors.textPrimary },
  // 7.36:1 on the card, 6.2:1 on the selected layer.
  source: { ...typography.caption, color: colors.textSecondary },
  trailing: { flexShrink: 0, maxWidth: '45%', alignItems: 'flex-end', gap: 1 },
  figure: { ...typography.label, flexShrink: 0, color: colors.textPrimary, fontVariant: ['tabular-nums'], textAlign: 'right' },
  change: { ...typography.caption, fontVariant: ['tabular-nums'] },
  // The price inks: up 4.9:1, down 5.8:1 on the card.
  up: { color: colors.positive },
  down: { color: colors.negative },
});
