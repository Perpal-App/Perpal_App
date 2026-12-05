import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';

export type MarketFilter = 'all' | 'gainers' | 'losers' | 'favorites';

const FILTERS: readonly { readonly id: MarketFilter; readonly label: string; readonly icon: Icon3DName }[] = [
  { id: 'all', label: 'All', icon: 'grid' },
  { id: 'gainers', label: 'Gainers', icon: 'up' },
  { id: 'losers', label: 'Losers', icon: 'down' },
  { id: 'favorites', label: 'Favorites', icon: 'star' },
];

const CHIP_HEIGHT = 36;
const ICON_SIZE = 18;
const PRESSED_SCALE = 0.95;

/**
 * The list's filters as micro badges, one line: each a pill with its 3D mark and a short label.
 * The chosen one carries the selected state layer and the brand ink, the same treatment as the tab
 * bar's chip; the others are plain. The row scrolls sideways when the text is large.
 */
export function MarketFilters({
  counts,
  filter,
  onFilter,
}: {
  /** How many markets each filter holds, when known; shown beside the label. */
  readonly counts: Partial<Record<MarketFilter, number>>;
  readonly filter: MarketFilter;
  readonly onFilter: (next: MarketFilter) => void;
}) {
  return (
    <ScrollView
      accessibilityRole="radiogroup"
      contentContainerStyle={styles.row}
      horizontal
      showsHorizontalScrollIndicator={false}
    >
      {FILTERS.map((item) => (
        <Chip
          count={counts[item.id]}
          icon={item.icon}
          key={item.id}
          label={item.label}
          on={filter === item.id}
          onPress={() => onFilter(item.id)}
        />
      ))}
    </ScrollView>
  );
}

function Chip({
  count,
  icon,
  label,
  on,
  onPress,
}: {
  readonly count: number | undefined;
  readonly icon: Icon3DName;
  readonly label: string;
  readonly on: boolean;
  readonly onPress: () => void;
}) {
  const pressed = useSharedValue(0);
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - pressed.get() * (1 - PRESSED_SCALE) }],
  }));
  return (
    <Pressable
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      hitSlop={6}
      onPress={onPress}
      onPressIn={() => pressed.set(withSpring(1, motion.tabBar.press))}
      onPressOut={() => pressed.set(withSpring(0, motion.tabBar.press))}
    >
      <Animated.View style={[styles.chip, on && styles.chipOn, pressStyle]}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name={icon} size={ICON_SIZE} />
        </View>
        <Text style={[styles.label, on && styles.labelOn]}>{label}</Text>
        {count === undefined ? null : (
          <Text style={[styles.count, on && styles.labelOn]}>{count}</Text>
        )}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs, paddingHorizontal: layout.screenPadding },
  // Unchosen: a quiet white pill with a hairline, so each reads as a control on the page.
  chip: {
    height: CHIP_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs - 2,
    paddingLeft: spacing.sm - 2,
    paddingRight: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: light.sheet,
  },
  // Chosen: violet9 at 12% over the page (#E1DAEE), no border, violet11 ink (4.88:1).
  chipOn: { borderColor: 'transparent', backgroundColor: light.marketRowPressed },
  // 7.55:1 on white.
  label: { ...typography.label, color: colors.textSecondary },
  labelOn: { color: light.link },
  count: { ...typography.caption, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
});
