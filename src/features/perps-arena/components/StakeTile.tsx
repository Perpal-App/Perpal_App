import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { LineIcon } from '@/assets/svg/line/LineIcon';
import { RollingText } from '@/components/motion/RollingText';
import { PressableScale } from '@/components/ui/PressableScale';
import { dp, textCap } from '@/theme/density';
import { colors, interfaceType, layout, light, motion, radii, spacing } from '@/theme/tokens';
import type { Tier } from '@/integrations/perps-arena/protocol';

import { WaitingFaces } from './WaitingFaces';

const ICON = dp(28);
const CHECK = dp(24);
const LIP = dp(3);
const FACES_HEIGHT = dp(28);
const CHECK_IN = ZoomIn.springify().duration(motion.arena.checkIn.duration).dampingRatio(motion.arena.checkIn.dampingRatio);
const CHECK_OUT = FadeOut.duration(motion.arena.checkOutMs);
const chosen = light.filterKey.violet;

/**
 * One quick-match stake: a raised tile with the stake's coins, the amount, and who is waiting at it (cat
 * faces and the count). A checkbox: chosen tiles take the violet key (fill on a deeper lip, ink 6.4:1 on
 * it) and a tick; tiles not chosen are white on a grey lip with an empty ring, so the state never rests on
 * colour alone.
 */
export function StakeTile({ checked, count, disabled, index, offline, onPress, tier }: {
  readonly checked: boolean;
  readonly count: number | undefined;
  readonly disabled: boolean;
  readonly index: number;
  readonly offline: boolean;
  readonly onPress: () => void;
  readonly tier: Tier;
}) {
  const activity = count === undefined ? (offline ? 'Unavailable' : 'Checking…')
    : count === 0 ? 'No one waiting' : `${count} waiting`;
  const face = checked ? chosen.fill : light.sheet;
  return (
    <PressableScale
      accessibilityLabel={`${tier} USDC, ${activity}`}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      pressedScale={0.96}
      style={[styles.lip, checked && styles.lipOn]}
    >
      <View style={[styles.face, { backgroundColor: face }]}>
        <View style={styles.top}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon3D name="coins" size={ICON} />
          </View>
          <View style={styles.checkSlot}>
            {checked ? (
              <Animated.View entering={CHECK_IN} exiting={CHECK_OUT} key="on" style={styles.checkOn}>
                <LineIcon color={light.textOnSolid} name="check" size={dp(16)} />
              </Animated.View>
            ) : <View key="off" style={styles.checkOff} />}
          </View>
        </View>
        <View style={styles.stake}>
          <Text maxFontSizeMultiplier={textCap(1.15)} style={[styles.amount, checked && styles.inkOn]}>{tier}</Text>
          <Text maxFontSizeMultiplier={textCap(1.15)} style={[styles.unit, checked && styles.inkOn]}>USDC</Text>
        </View>
        <View style={styles.who}>
          <WaitingFaces count={count ?? 0} ring={face} seed={index} />
          <View style={styles.countBox}>
            <RollingText style={[styles.count, checked && styles.inkOn]} text={activity} />
          </View>
        </View>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // The raised lip under the face: the neutral button lip, or the violet key's lip when chosen.
  lip: {
    flexBasis: '45%', flexGrow: 1, minHeight: layout.minTouchTarget, paddingBottom: LIP,
    borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.neutralLip,
  },
  lipOn: { backgroundColor: chosen.lip },
  face: { gap: spacing.xs, padding: spacing.md, borderRadius: radii.lg, borderCurve: 'continuous' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  checkSlot: { width: CHECK, height: CHECK, alignItems: 'center', justifyContent: 'center' },
  // An empty ring in the input outline (3.4:1 on white), the tick on the key's deep ink (white on it 8.9:1).
  checkOff: { width: CHECK, height: CHECK, borderRadius: CHECK / 2, borderWidth: dp(1.8), borderColor: light.outline },
  checkOn: {
    width: CHECK, height: CHECK, borderRadius: CHECK / 2, alignItems: 'center', justifyContent: 'center',
    backgroundColor: chosen.ink,
  },
  stake: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.xxs },
  amount: { ...interfaceType.figureLarge, color: light.text },
  unit: { ...interfaceType.caption, fontWeight: '600', color: colors.textSecondary },
  inkOn: { color: chosen.ink },
  who: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: FACES_HEIGHT },
  countBox: { flex: 1, minWidth: 0 },
  count: { ...interfaceType.figureCaption, color: colors.textSecondary },
});
