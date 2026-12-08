import { useRouter } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { PortfolioTabs } from '@/features/portfolio/components/PortfolioTabs';
import { colors, motion, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

export type PortfolioSection = 'assets' | 'positions';

/**
 * The lower half of the portfolio: what is held and what is open now, one at a time under a segmented
 * control. Assets first, as the view the screen opens on; positions second, with their count on the
 * segment so an open position is never out of sight just because its list is. History lives on its own
 * screen.
 *
 * Both lists stay mounted and the one not chosen is taken out of the layout, so switching back finds
 * it where it was left.
 * The one arriving fades in with a few points of travel from the side the thumb went, which is what makes
 * the control and the content read as one movement.
 */
export function PortfolioSections({
  assets,
  onSectionChange,
  positionCount,
  positions,
  section,
}: {
  readonly assets: ReactNode;
  readonly onSectionChange: (section: PortfolioSection) => void;
  readonly positionCount: number;
  /** What is open, or `null` when nothing is, for the empty state. */
  readonly positions: ReactNode;
  readonly section: PortfolioSection;
}) {
  return (
    <View style={styles.sections}>
      <PortfolioTabs
        accessibilityLabel="Portfolio view"
        onSelect={onSectionChange}
        options={[
          { id: 'assets', label: 'Assets' },
          { count: positionCount, id: 'positions', label: 'Positions' },
        ]}
        selected={section}
      />
      <Pane active={section === 'assets'} grow side={-1}>{assets}</Pane>
      <Pane active={section === 'positions'} grow={positions === null} side={1}>
        {positions ?? <NoPositions />}
      </Pane>
    </View>
  );
}

/**
 * One section's content. Out of the layout while it is not chosen, and arriving, when it is, from the
 * side its segment sits on: `-1` the left, `1` the right. Already in place on the first render, so the
 * screen does not open on an animation.
 */
function Pane({
  active,
  children,
  grow = false,
  side,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
  /** Fills the rest of the screen, so an empty state can centre in it. */
  readonly grow?: boolean;
  readonly side: -1 | 1;
}) {
  const reduceMotion = useReducedMotion();
  const arrival = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    // Reset while hidden, so the first frame it is shown again is already the start of its arrival.
    if (!active) {
      arrival.set(0);
      return;
    }
    arrival.set(reduceMotion ? 1 : withTiming(1, {
      duration: motion.segment.pane.duration,
      easing: Easing.out(Easing.cubic),
    }));
  }, [active, arrival, reduceMotion]);

  const arrivalStyle = useAnimatedStyle(() => ({
    opacity: arrival.value,
    transform: [{ translateX: (1 - arrival.value) * side * motion.segment.pane.travel }],
  }));

  return (
    <Animated.View
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      style={[arrivalStyle, grow && styles.grow, !active && styles.hidden]}
    >
      {children}
    </Animated.View>
  );
}

/** Nothing open: the markets mark, one line, and the way to find a trade, centred in the space below. */
function NoPositions() {
  const router = useRouter();
  return (
    <View style={styles.empty}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name="trend" size={EMPTY_ICON} />
      </View>
      <Text accessibilityRole="header" style={styles.emptyTitle}>No open positions</Text>
      <ChunkyButton
        label="Explore markets"
        onPress={() => router.navigate('/(tabs)/trade')}
        size="compact"
        style={styles.emptyAction}
      />
    </View>
  );
}

const EMPTY_ICON = dp(48);

const styles = StyleSheet.create({
  // Grows into the screen below the summary, so an empty pane can centre in what is left.
  sections: { flexGrow: 1, gap: spacing.sm },
  hidden: { display: 'none' },
  grow: { flexGrow: 1 },
  empty: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
  },
  emptyTitle: { ...typography.rowLabel, color: colors.textPrimary },
  emptyAction: { minWidth: dp(200), marginTop: spacing.xs },
});
