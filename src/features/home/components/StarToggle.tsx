import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { light, motion } from '@/theme/tokens';
import { dp } from '@/theme/density';

const STAR = dp(26);
const SLOT = dp(32);
const SPARKS = 6;
const SPARK = dp(5);
const STAR_PATH = 'M11.41 4.14Q12 2.8 12.59 4.14L14.38 8.15Q14.7 8.88 15.5 8.96L19.86 9.42Q21.32 9.57 20.23 10.55L16.97 13.49Q16.37 14.02 16.54 14.8L17.46 19.1Q17.76 20.53 16.49 19.8L12.69 17.6Q12 17.2 11.31 17.6L7.51 19.8Q6.24 20.53 6.54 19.1L7.46 14.8Q7.63 14.02 7.03 13.49L3.77 10.55Q2.68 9.57 4.14 9.42L8.5 8.96Q9.3 8.88 9.62 8.15Z';

/**
 * A market's favourite star, bare on its tile: the app's 3D gold star when kept, a clear outline in the
 * tile's ink when not.
 *
 * Keeping one is a small celebration: the star dips, then springs up past its size with a little turn and
 * settles, a ring of gold sparks bursts out of it and fades, and a light haptic lands with it. Letting one
 * go is quieter: a short shrink and spring back. Transform and opacity on the UI thread, started on the
 * press; none of it under reduce motion.
 *
 * Cheap to mount, because every market tile has one: two animated styles in all (the star, and the spark
 * ring as one layer whose six dots are drawn in place and burst by scaling the ring), and a plain
 * `Pressable`, so a row of tiles mounting never stalls a frame.
 */
export function StarToggle({ ink, label, on, onToggle }: {
  /** The outline's ink on its tile. */
  readonly ink: string;
  readonly label: string;
  readonly on: boolean;
  readonly onToggle: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const turn = useSharedValue(0);
  const burst = useSharedValue(0);
  const press = () => {
    const keeping = !on;
    onToggle();
    if (reduceMotion) return;
    if (keeping) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      scale.set(withSequence(
        withTiming(0.72, { duration: motion.star.dipMs, easing: Easing.out(Easing.quad) }),
        withSpring(1, motion.star.pop),
      ));
      turn.set(withSequence(withTiming(-14, { duration: motion.star.dipMs }), withSpring(0, motion.star.pop)));
      burst.set(0);
      burst.set(withTiming(1, { duration: motion.star.burstMs, easing: Easing.out(Easing.cubic) }));
    } else {
      scale.set(withSequence(withTiming(0.82, { duration: motion.star.dipMs }), withSpring(1, motion.star.settle)));
    }
  };
  const starStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }, { rotate: `${turn.get()}deg` }] }));
  // The ring grows from inside the star to past it and fades: the dots fly out together.
  const ringStyle = useAnimatedStyle(() => {
    const p = burst.get();
    return { opacity: p === 0 || p === 1 ? 0 : 1 - p, transform: [{ scale: 0.4 + p * 0.9 }] };
  });
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      hitSlop={8}
      onPress={press}
      style={styles.slot}
    >
      <Animated.View pointerEvents="none" style={[styles.ring, ringStyle]}>
        {SPARK_SPOTS.map((spot) => <View key={`${spot.left}:${spot.top}`} style={[styles.spark, spot]} />)}
      </Animated.View>
      <Animated.View style={starStyle}>
        {on ? <Icon3D name="star" size={STAR} /> : (
          <Svg height={STAR} viewBox="0 0 24 24" width={STAR}>
            <Path d={STAR_PATH} fill="none" stroke={ink} strokeLinejoin="round" strokeWidth={1.8} />
          </Svg>
        )}
      </Animated.View>
    </Pressable>
  );
}

/** The six dots' places on a ring `motion.star.sparkReach` out from the centre, starting at the top. */
const RING = SLOT + motion.star.sparkReach * 2;
const SPARK_SPOTS = Array.from({ length: SPARKS }, (_, at) => {
  const angle = (((360 / SPARKS) * at - 90) * Math.PI) / 180;
  const centre = RING / 2;
  const reach = motion.star.sparkReach + SLOT / 2 - SPARK;
  return { left: centre + Math.cos(angle) * reach - SPARK / 2, top: centre + Math.sin(angle) * reach - SPARK / 2 };
});

const styles = StyleSheet.create({
  // 32 to see, 48 to touch with its slop.
  slot: { width: SLOT, height: SLOT, alignItems: 'center', justifyContent: 'center' },
  // The spark ring, centred on the slot and larger than it; it is scaled, never re-laid.
  ring: {
    position: 'absolute',
    left: (SLOT - RING) / 2,
    top: (SLOT - RING) / 2,
    width: RING,
    height: RING,
  },
  // A gold bead at its place on the ring.
  spark: {
    position: 'absolute',
    width: SPARK,
    height: SPARK,
    borderRadius: SPARK / 2,
    backgroundColor: light.object3dGold.base,
  },
});
