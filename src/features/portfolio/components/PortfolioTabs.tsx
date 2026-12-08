import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { colors, light, motion, neutral, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const HEIGHT = dp(52);
const INSET = dp(4);
/** The track's edge: a hairline-plus grey round the white track. */
const EDGE = 1;
/** The thumb's lip, the same depth language as the raised buttons. */
const LIP = dp(3);

/**
 * Two or more views switched in place (Assets | Positions), in the app's raised, gamified style: a
 * white track with a quiet grey edge on the grey page, and a graphite thumb in the balance card's own
 * material, sitting on its darker lip like the raised buttons, that glides to the chosen segment on the
 * segment spring and squashes a little as it lands. Labels in the brand face: white on the thumb
 * (10.4:1), dark grey on the track (7.9:1). A count rides beside its label. Transform only, on the UI thread; the track is measured once, not every frame.
 */
export function PortfolioTabs<T extends string>({
  accessibilityLabel,
  onSelect,
  options,
  selected,
}: {
  readonly accessibilityLabel: string;
  readonly onSelect: (id: T) => void;
  readonly options: readonly { readonly id: T; readonly label: string; readonly count?: number }[];
  readonly selected: T;
}) {
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const index = Math.max(0, options.findIndex((option) => option.id === selected));
  // The measured width includes the track's edge on both sides; the thumb travels inside it.
  const segment = width === 0 ? 0 : (width - (INSET + EDGE) * 2) / options.length;
  const offset = useSharedValue(index);
  // 1 while travelling: the thumb stretches a touch along its path and settles back as it lands.
  const travel = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) {
      offset.set(index);
      return;
    }
    offset.set(withSpring(index, motion.segment.slide));
    travel.set(withSequence(withTiming(1, { duration: 90 }), withSpring(0, motion.segment.press)));
  }, [index, offset, reduceMotion, travel]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: offset.get() * segment },
      { scaleX: 1 + travel.get() * 0.06 },
      { scaleY: 1 - travel.get() * 0.06 },
    ],
  }));
  const measure = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tablist"
      onLayout={measure}
      style={styles.track}
    >
      {segment === 0 ? null : (
        <Animated.View pointerEvents="none" style={[styles.thumb, { width: segment }, thumbStyle]} />
      )}
      {options.map((option) => {
        const on = option.id === selected;
        return (
          <Pressable
            accessibilityLabel={option.count === undefined ? option.label : `${option.label}, ${option.count}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            key={option.id}
            onPress={() => {
              if (on) return;
              if (Platform.OS === 'ios') void Haptics.selectionAsync();
              onSelect(option.id);
            }}
            style={styles.segment}
          >
            <Text style={[styles.label, on && styles.labelOn]}>{option.label}</Text>
            {option.count === undefined || option.count === 0 ? null : (
              <View style={[styles.count, on && styles.countOn]}>
                <Text style={[styles.countText, on && styles.countTextOn]}>{option.count}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: HEIGHT,
    flexDirection: 'row',
    padding: INSET,
    borderRadius: radii.pill,
    // A white track on the grey page (white pills on grey, never grey on grey), its edge a quiet grey
    // step (neutral 5), so the graphite thumb reads as the one thing set in it.
    borderWidth: EDGE,
    borderColor: neutral[5],
    backgroundColor: light.sheet,
  },
  // A raised graphite key, the balance card's own material: its face on its darker lip.
  thumb: {
    position: 'absolute',
    top: INSET,
    bottom: INSET,
    left: INSET,
    borderRadius: radii.pill,
    borderBottomWidth: LIP,
    borderBottomColor: light.balanceCardLip,
    backgroundColor: light.balanceCard,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs - dp(2),
    paddingBottom: LIP / 2,
  },
  // 7.9:1 on the white track; white on the graphite key 10.4:1.
  label: { ...typography.buttonCompact, color: colors.textSecondary },
  labelOn: { ...typography.button, fontSize: typography.buttonCompact.fontSize, color: light.textOnSolid },
  count: {
    minWidth: dp(20),
    alignItems: 'center',
    paddingHorizontal: spacing.xxs + 1,
    borderRadius: radii.pill,
    // The page grey on the white track (14.6:1 for its number); on the thumb, the card's rim.
    backgroundColor: colors.background,
  },
  countOn: { backgroundColor: light.balanceCardRim },
  countText: { ...typography.caption, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  countTextOn: { color: light.textOnSolid },
});
