import { StyleSheet, View } from 'react-native';
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated';

import { AVATARS } from '@/components/brand/catAvatars';
import { dp } from '@/theme/density';
import { motion } from '@/theme/tokens';

const FACE = dp(24);
const OVERLAP = dp(8);
const RING = dp(2);
const MAX_FACES = 3;
const FACE_IN = ZoomIn.springify().duration(motion.arena.avatarIn.duration).dampingRatio(motion.arena.avatarIn.dampingRatio);
const FACE_OUT = FadeOut.duration(motion.arena.avatarOutMs);

/**
 * Players waiting at a stake, as Perpal's cat faces overlapping in a row: one face per player, three at most.
 * The lobby reports a count, not who is waiting, so each stake shows its own fixed run of faces (`seed`), and
 * the written count beside the stack carries the number. Each face sits in a ring of the surface it is on
 * (`ring`) so the overlap reads as separate discs. Faces pop in and fade out as the count changes.
 * Decorative: hidden from screen readers.
 */
export function WaitingFaces({ count, ring, seed }: {
  readonly count: number;
  readonly ring: string;
  readonly seed: number;
}) {
  const shown = Math.min(count, MAX_FACES);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.row}>
      {Array.from({ length: shown }, (_, index) => {
        const Avatar = AVATARS[(seed * MAX_FACES + index) % AVATARS.length] ?? AVATARS[0];
        return (
          <Animated.View
            entering={FACE_IN}
            exiting={FACE_OUT}
            key={index}
            style={[styles.face, { borderColor: ring, zIndex: MAX_FACES - index }, index > 0 && styles.overlap]}
          >
            <Avatar size={FACE} />
          </Animated.View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  face: {
    width: FACE + RING * 2, height: FACE + RING * 2, borderRadius: (FACE + RING * 2) / 2,
    borderWidth: RING, overflow: 'hidden',
  },
  overlap: { marginLeft: -OVERLAP },
});
