import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

const LOGO_SIZE = 40;
/** 64 tall, in a card whose rows sit 16 in from its 32 corner: rows take 32 − 16 = 16. */
const ROW_HEIGHT = 64;

/**
 * One token in the picker: its logo (from the token metadata read, nothing bundled), its symbol and
 * which wallet holds it, and the balance on the right. The chosen row carries the selected state
 * layer and a tick, so selection never rests on colour alone.
 */
export function TokenPickerRow({
  balance,
  logoUrl,
  onPress,
  selected,
  source,
  symbol,
}: {
  /** Already formatted; null when unknown. */
  readonly balance: string | null;
  readonly logoUrl: string | null;
  readonly onPress: () => void;
  readonly selected: boolean;
  /** Which wallet holds it, when both do. */
  readonly source: string | null;
  readonly symbol: string;
}) {
  return (
    <Pressable
      accessibilityLabel={[symbol, source, balance].filter(Boolean).join(', ')}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, selected && styles.selected, pressed && !selected && styles.pressed]}
    >
      <TokenLogo size={LOGO_SIZE} url={logoUrl} />
      <View style={styles.name}>
        <Text style={styles.symbol}>{symbol}</Text>
        {source === null ? null : <Text style={styles.source}>{source}</Text>}
      </View>
      {balance === null ? null : <Text style={styles.balance}>{balance}</Text>}
      <View style={styles.tick}>
        {selected ? (
          <Svg height={18} viewBox="0 0 24 24" width={18}>
            <Path d="M5 12.5 10 17.5 19 7" fill="none" stroke={light.caret} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.6} />
          </Svg>
        ) : null}
      </View>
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
  // State layers over the card surface (#F8F8F8): selected 12%, pressed 12% (perpal-color-design).
  selected: { backgroundColor: light.tabActiveFill },
  pressed: { backgroundColor: light.tabPressedFill },
  name: { flex: 1, minWidth: 0 },
  symbol: { ...typography.label, color: colors.textPrimary },
  // 7.36:1 on the card, 6.2:1 on the selected layer.
  source: { ...typography.caption, color: colors.textSecondary },
  balance: { ...typography.label, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  tick: { width: 18, alignItems: 'center' },
});
