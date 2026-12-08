import { memo, useEffect } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { PressableScale } from '@/components/ui/PressableScale';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

export type PillOption<T extends string> = { readonly id: T; readonly label: string };

const HEIGHT = dp(40);

/**
 * A row of text filter pills in a fixed order, white on the page, the chosen one solid dark with a white
 * label. One scrolls sideways when they do not fit; nothing moves on its own.
 *
 * Choosing is instant on the UI thread: each pill holds its dark fill and white label from the start, and
 * the tap moves one shared index, which crossfades the old pill out and the new one in
 * (`motion.tiles.pillMs`). Opacity only, nothing re-laid. The change is then rendered at once, so what the
 * filter shows lands with the pill. Under reduce motion the fill switches without fading.
 */
function PillFiltersBase<T extends string>({ inset, onSelect, options, selected }: {
  /** The row's own side padding, so the first pill lands on the screen's gutter and the row can bleed. */
  readonly inset: number;
  readonly onSelect: (id: T) => void;
  readonly options: readonly PillOption<T>[];
  readonly selected: T;
}) {
  const reduceMotion = useReducedMotion();
  const index = Math.max(0, options.findIndex((option) => option.id === selected));
  const active = useSharedValue(index);
  useEffect(() => { active.set(index); }, [active, index]);
  return (
    <ScrollView
      accessibilityRole="tablist"
      contentContainerStyle={[styles.row, { paddingHorizontal: inset }]}
      horizontal
      showsHorizontalScrollIndicator={false}
    >
      {options.map((option, at) => (
        <Pill
          active={active}
          index={at}
          key={option.id}
          label={option.label}
          on={option.id === selected}
          onPress={() => {
            if (option.id === selected) return;
            active.set(at);
            onSelect(option.id);
          }}
          reduceMotion={reduceMotion}
        />
      ))}
    </ScrollView>
  );
}

/** Memoised, so the screen's feed ticks never redraw the pills: they change only with their own props. */
export const PillFilters = memo(PillFiltersBase) as typeof PillFiltersBase;

function Pill({ active, index, label, on, onPress, reduceMotion }: {
  readonly active: SharedValue<number>;
  readonly index: number;
  readonly label: string;
  readonly on: boolean;
  readonly onPress: () => void;
  readonly reduceMotion: boolean;
}) {
  const shown = useSharedValue(on ? 1 : 0);
  useAnimatedReaction(() => active.get() === index, (now, before) => {
    if (before === null || now === before) return;
    const target = now ? 1 : 0;
    shown.set(reduceMotion ? target : withTiming(target, { duration: motion.tiles.pillMs }));
  }, [reduceMotion]);
  const fill = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const offLabel = useAnimatedStyle(() => ({ opacity: 1 - shown.get() }));
  return (
    <PressableScale
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      pressedScale={0.97}
      style={styles.pill}
    >
      {/* The pill's own dark fill and its two labels, crossfaded together, so nothing can drift apart. */}
      <Animated.View pointerEvents="none" style={[styles.fill, fill]} />
      <Animated.Text style={[styles.label, styles.labelOff, offLabel]}>{label}</Animated.Text>
      <Animated.View pointerEvents="none" style={[styles.onLayer, fill]}>
        <Text style={[styles.label, styles.labelOn]}>{label}</Text>
      </Animated.View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs },
  // 40 tall, 20 in at the sides, fully round, clipped so the fill takes its corners. White on the page.
  pill: {
    minHeight: HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    overflow: 'hidden',
    borderRadius: radii.pill,
    backgroundColor: light.pillOff,
  },
  fill: { ...StyleSheet.absoluteFill, backgroundColor: light.pillOn },
  onLayer: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  label: typography.pillLabel,
  // 16.9:1 on white; white 16.9:1 on the dark fill.
  labelOff: { color: colors.textPrimary },
  labelOn: { color: light.textOnSolid },
});
