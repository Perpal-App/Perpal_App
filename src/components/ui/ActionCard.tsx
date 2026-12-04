import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';

/**
 * Card geometry on the 8-point radius scale, stepping down 8 per nesting level so every level reads
 * as the same family of curves: card 32, the surfaces in it 24, the plate on those 16, the marks on
 * that 8, and pills for buttons. Where a level sits on its parent's padding of 8 the step is also
 * exactly concentric (16 − 8 = 8).
 */
const CARD_RADIUS = radii.panel; // 32
const CARD_PADDING = spacing.md; // 16, on every side and for the header, so all edges align
export const ACTION_CARD_INNER_RADIUS = CARD_RADIUS - spacing.xs; // 24, one step below the card
const CARD_MARGIN = spacing.xs; // 8
const CLOSE_SIZE = 40;
const SCRIM_OPACITY = 0.4;

const { actionCard } = motion;
const FADE_IN = { duration: actionCard.fadeMs, easing: Easing.out(Easing.cubic) } as const;
const CLOSE = { duration: actionCard.closeMs, easing: Easing.in(Easing.cubic) } as const;
const REDUCED = { duration: 120 } as const;

/**
 * A floating card for a short task (receive, swap, send) over the current screen instead of a new
 * one. It sizes to its content and scrolls only when the content is taller than the space left by
 * the safe area and the keyboard. The scrim, the close button, and Android's back button dismiss it.
 *
 * Drawn in the app's own tree, not a native modal. Presenting a modal window took several frames
 * before anything could move, so a tap looked ignored and the card then arrived all at once. Here the
 * card mounts in the commit after the tap and its entrance starts in the effect straight after, on
 * the UI thread: it rises and settles on a duration-based spring while it fades in, and leaves
 * quicker on an ease-in curve (`motion.actionCard`). It stays mounted until its exit has finished.
 *
 * It is a floating layer above the screen rather than a screen, so it keeps its own safe-area edges.
 */
export function ActionCard({
  children,
  onClose,
  title,
  visible,
}: {
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly title: string;
  readonly visible: boolean;
}) {
  const reduceMotion = useReducedMotion();
  // Mounted while shown and through the exit. Set during render, so the card is in the same commit
  // as the request to show it, not one render later.
  const [present, setPresent] = useState(visible);
  if (visible && !present) setPresent(true);
  // Only while the card fades: drawn as one cached layer, so fading a card of content composites a
  // bitmap instead of redrawing every view through an offscreen pass. Dropped once it has landed.
  const [settling, setSettling] = useState(false);
  const rise = useSharedValue(0);
  const fade = useSharedValue(0);
  const leaving = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      leaving.set(0);
      setSettling(true);
      rise.set(reduceMotion ? 1 : withSpring(1, actionCard.open));
      fade.set(withTiming(1, reduceMotion ? REDUCED : FADE_IN, (done) => {
        if (done === true) runOnJS(setSettling)(false);
      }));
      return;
    }
    leaving.set(1);
    setSettling(true);
    rise.set(withTiming(0, reduceMotion ? REDUCED : CLOSE));
    fade.set(withTiming(0, reduceMotion ? REDUCED : CLOSE, (done) => {
      if (done === true) {
        runOnJS(setSettling)(false);
        runOnJS(setPresent)(false);
      }
    }));
  }, [fade, leaving, reduceMotion, rise, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose, visible]);

  const scrimStyle = useAnimatedStyle(() => ({ opacity: fade.get() * SCRIM_OPACITY }));
  const cardStyle = useAnimatedStyle(() => {
    if (reduceMotion) return { opacity: fade.get() };
    const p = rise.get();
    const travel = leaving.get() === 1 ? actionCard.closeTravel : actionCard.travel;
    return {
      opacity: fade.get(),
      transform: [
        { translateY: (1 - p) * travel },
        { scale: actionCard.fromScale + (1 - actionCard.fromScale) * p },
      ],
    };
  });

  if (!present) return null;

  return (
    <View pointerEvents={visible ? 'box-none' : 'none'} style={StyleSheet.absoluteFill}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]} />
      <Pressable
        accessibilityLabel={`Close ${title}`}
        accessibilityRole="button"
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView edges={['top', 'bottom']} pointerEvents="box-none" style={styles.fill}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          pointerEvents="box-none"
          style={styles.anchor}
        >
          <Animated.View
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            renderToHardwareTextureAndroid={Platform.OS === 'android' && settling}
            shouldRasterizeIOS={Platform.OS === 'ios' && settling}
            style={[styles.card, cardStyle]}
          >
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                hitSlop={4}
                onPress={onClose}
                style={({ pressed }) => [styles.close, pressed && styles.closePressed]}
              >
                <Svg fill="none" height={16} viewBox="0 0 16 16" width={16}>
                  <Path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" stroke={colors.textPrimary} strokeLinecap="round" strokeWidth={2} />
                </Svg>
              </Pressable>
            </View>
            <ScrollView
              bounces={false}
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.scroll}
            >
              {children}
            </ScrollView>
          </Animated.View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { backgroundColor: light.scrim },
  // Bottom-anchored with an 8-point margin, so the card floats inside the screen's rounded corners.
  anchor: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    padding: CARD_MARGIN,
  },
  card: {
    flexShrink: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surface,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingTop: CARD_PADDING,
    paddingHorizontal: CARD_PADDING,
    paddingBottom: spacing.md,
  },
  title: { ...typography.cardTitle, flexShrink: 1, color: colors.textPrimary },
  close: {
    width: CLOSE_SIZE,
    height: CLOSE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: CLOSE_SIZE / 2,
    backgroundColor: colors.surfaceElevated,
  },
  closePressed: { backgroundColor: colors.controlFill },
  scroll: { flexGrow: 0 },
  body: {
    gap: spacing.md,
    paddingHorizontal: CARD_PADDING,
    paddingBottom: CARD_PADDING,
  },
});
