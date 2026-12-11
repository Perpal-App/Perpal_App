import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Object3D } from '@/assets/svg/icons3d/Object3D';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { PressableScale } from '@/components/ui/PressableScale';
import { bandTone, sentence } from '@/features/home/components/moodBands';
import { OpenKey } from '@/features/home/components/OpenKey';
import type { FearGreedState } from '@/features/home/hooks/useFearGreed';
import { openActionCard } from '@/storage/actionCard';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const ICON = dp(32);
const KEY = dp(44);
/** A full disc on the 24 grid, the ball's silhouette. */
const BALL = 'M12 1.6a10.4 10.4 0 1 1 0 20.8 10.4 10.4 0 0 1 0-20.8Z';
/** The key's slot leaves room for the rings to grow inside the row, never past its edge. */
const SLOT = dp(52);

/** Whether Home has anything to show for Fear & Greed: a reading, or the first one on its way. */
export function hasMarketMood({ data, status }: FearGreedState): boolean {
  return data !== null || status === 'loading';
}

/**
 * Fear & Greed on Home: one flat white row (no lip, no shadow), the gauge's 3D mark, the name with today's band under it in
 * the band's colour, and at the right today's reading on a 3D ball in that colour, set in a round face,
 * with rings rippling
 * out of it, which says both that the reading is live and that the row opens. Tapping it raises the full
 * card from the bottom (the swap card's `ActionCard`, through the tab shell's card host).
 *
 * While the first reading loads the row holds its shape with placeholders and cannot be opened. With no
 * reading and none coming, Home leaves the row out (`hasMarketMood`): no error is ever drawn.
 */
export function MarketMoodRow({ data }: FearGreedState) {
  const ready = data !== null;
  const tone = ready ? bandTone(data.classification) : null;
  return (
    <PressableScale
      accessibilityHint={ready ? 'Shows the gauge, the last 30 days and past values' : undefined}
      accessibilityLabel={ready ? `Fear and Greed, ${data.value}, ${data.classification}` : 'Fear and Greed, loading'}
      accessibilityRole="button"
      accessibilityState={{ disabled: !ready }}
      disabled={!ready}
      onPress={() => openActionCard('market-mood')}
      pressedScale={0.985}
      style={styles.row}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name="gauge" size={ICON} />
      </View>
      <View style={styles.copy}>
        <Text style={styles.title}>Fear & Greed</Text>
        {ready && tone !== null ? (
          <Text style={[styles.band, { color: tone.deep }]}>{sentence(data.classification)}</Text>
        ) : (
          <SkeletonText role="label" width={dp(88)} />
        )}
      </View>
      <View style={styles.slot}>
        {ready && tone !== null ? (
          <>
            <Ripples color={tone.base} />
            {/* The reading on a 3D ball in its band's colour, lit from the upper left like the icons. */}
            <View style={styles.key}>
              <Object3D shape={BALL} size={KEY} tone={{ light: tone.base, base: tone.deep, deep: tone.shade }} />
              <View style={styles.keyFigure}>
                <Text maxFontSizeMultiplier={textCap(1.2)} style={styles.figure}>{data.value}</Text>
              </View>
            </View>
          </>
        ) : (
          <Skeleton height={KEY} radius={KEY / 2} width={KEY} />
        )}
      </View>
      <OpenKey />
    </PressableScale>
  );
}

/** Two rings that grow out of the key and fade, one behind the other, looping while Home is in front. */
function Ripples({ color }: { readonly color: string }) {
  const reduceMotion = useReducedMotion();
  const first = useSharedValue(0);
  const second = useSharedValue(0);
  useFocusEffect(useCallback(() => {
    if (reduceMotion) return undefined;
    const cycle = (delay: number) => withRepeat(withSequence(
      withTiming(0, { duration: 0 }),
      withDelay(delay, withTiming(1, { duration: motion.mood.rippleMs, easing: Easing.out(Easing.quad) })),
      withTiming(1, { duration: motion.mood.rippleRestMs + motion.mood.rippleMs / 2 - delay }),
    ), -1);
    first.set(cycle(0));
    second.set(cycle(motion.mood.rippleMs / 2));
    return () => {
      cancelAnimation(first);
      cancelAnimation(second);
      first.set(0);
      second.set(0);
    };
  }, [first, reduceMotion, second]));
  if (reduceMotion) return <View pointerEvents="none" style={[styles.ring, styles.stillRing, { borderColor: color }]} />;
  return (
    <>
      <Ring color={color} progress={first} />
      <Ring color={color} progress={second} />
    </>
  );
}

function Ring({ color, progress }: { readonly color: string; readonly progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      opacity: p === 0 ? 0 : motion.mood.rippleOpacity * (1 - p),
      transform: [{ scale: 1 + (motion.mood.rippleScale - 1) * p * (KEY / SLOT) }],
    };
  });
  return <Animated.View pointerEvents="none" style={[styles.ring, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  // Flat: one white face on the grey page, no edge, no lip, no shadow, the 24 corner. 12 above and below,
  // 16 at the sides, 12 between the parts.
  row: {
    minHeight: dp(72),
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
  },
  copy: { flex: 1, minWidth: 0, gap: dp(2) },
  // Poppins SemiBold 16, 16.9:1 on white; the band under it in its deep colour (4.6:1 or more).
  title: { ...typography.optionTitle, color: colors.textPrimary },
  band: typography.moodLabel,
  slot: { width: SLOT, height: SLOT, alignItems: 'center', justifyContent: 'center' },
  key: { width: KEY, height: KEY },
  // The figure centred on the ball's face, which sits a little above the ball's middle (its side drops).
  keyFigure: { position: 'absolute', top: 0, right: 0, bottom: dp(2), left: 0, alignItems: 'center', justifyContent: 'center' },
  // White, rounded and heavy, 18 or more: large text, 4.6:1 or more on the ball's deep face.
  figure: { ...typography.moodScore, color: light.textOnSolid },
  // A ring the key's size, centred under it; it grows to fill the slot as it fades.
  ring: { position: 'absolute', width: KEY, height: KEY, borderRadius: KEY / 2 },
  stillRing: { width: SLOT - dp(4), height: SLOT - dp(4), borderRadius: (SLOT - 4) / 2, borderWidth: 2, opacity: 0.5 },
});
