import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const { stack: STACK, dismiss } = motion.actionCard;
const CLOSE = { duration: STACK.closeMs, easing: Easing.out(Easing.quad) } as const;
const REDUCED = { duration: 120 } as const;
const CARD_PADDING = spacing.md; // 16
/** The card's corner: its rows sit 16 in and take 32 − 16 = 16, so the corners are concentric. */
const CARD_RADIUS = radii.panel; // 32
const CARD_WIDTH = dp(360);
/** A dim over the card beneath, lighter than the first scrim: the screen is already dimmed once. */
const SCRIM_SHARE = 0.7;

/**
 * A choice made inside an `ActionCard` (the token picker), shown as a card centred on the screen
 * over it, the way iOS presents a menu or a chooser: it grows in from just under its size and fades
 * in on a short spring with a breath of settle, while the card beneath recedes a little; it shrinks
 * and fades out quicker. A quiet label names the choice; tapping outside or Android back closes it
 * (outside taps are ignored just after opening, so the tap that opened it cannot close it).
 * Transform and opacity only, on the UI thread.
 *
 * Render it through `useActionCardLayer`, so it covers the card beneath rather than being clipped by
 * that card's scroll view.
 */
export function StackedCard({
  children,
  keyboard = false,
  label,
  onClose,
  scroll = true,
  showLabel = true,
  stack,
  visible,
}: {
  readonly children: ReactNode;
  readonly keyboard?: boolean;
  /** What is being chosen ("Select token"): the card's only heading, and its screen-reader name. */
  readonly label: string;
  readonly onClose: () => void;
  /** A virtualized picker supplies its own scroll view. */
  readonly scroll?: boolean;
  /** Hide the visible label when the content names itself (a search field); it stays the card's spoken name. */
  readonly showLabel?: boolean;
  /** The card beneath's recede value (`useActionCardStack`). */
  readonly stack: SharedValue<number> | null;
  readonly visible: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const [present, setPresent] = useState(visible);
  if (visible && !present) setPresent(true);
  const progress = useSharedValue(0);
  const leaving = useSharedValue(0);
  const openedAt = useRef(0);

  useEffect(() => {
    if (visible) {
      openedAt.current = Date.now();
      leaving.set(0);
      Keyboard.dismiss();
      progress.set(reduceMotion ? withTiming(1, REDUCED) : withSpring(1, STACK.open));
      return;
    }
    leaving.set(1);
    progress.set(withTiming(0, reduceMotion ? REDUCED : CLOSE, (done) => {
      if (done === true) runOnJS(setPresent)(false);
    }));
  }, [leaving, progress, reduceMotion, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    // Registered after the card beneath, so it is asked first.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose, visible]);

  useAnimatedReaction(
    () => (reduceMotion ? 0 : Math.min(Math.max(progress.get(), 0), 1)),
    (value) => stack?.set(value),
    [reduceMotion, stack],
  );
  useEffect(() => () => stack?.set(0), [stack]);

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: Math.min(Math.max(progress.get(), 0), 1) * light.scrimOpacity * SCRIM_SHARE,
  }));
  const cardStyle = useAnimatedStyle(() => {
    const p = progress.get();
    if (reduceMotion) return { opacity: p };
    // Leaving shrinks only a little: it should read as stepping back, not collapsing.
    const from = leaving.get() === 1 ? STACK.leaveScale : STACK.fromScale;
    return {
      // A gentle fade that lands as the scale settles, rather than snapping fully opaque early.
      opacity: Math.min(Math.max(p * 1.25, 0), 1),
      transform: [{ scale: from + (1 - from) * p }],
    };
  });

  if (!present) return null;

  const tapOutside = () => {
    if (Date.now() - openedAt.current < dismiss.tapGuardMs) return;
    onClose();
  };

  return (
    <View pointerEvents={visible ? 'box-none' : 'none'} style={StyleSheet.absoluteFill}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]} />
      <Pressable
        accessibilityLabel={`Close ${label}`}
        accessibilityRole="button"
        onPress={tapOutside}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView edges={['top', 'bottom']} pointerEvents="box-none" style={styles.safeArea}>
        <KeyboardAvoidingView behavior="padding" enabled={keyboard} pointerEvents="box-none" style={styles.center}>
          <Animated.View
            accessibilityLabel={label}
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            style={[styles.card, cardStyle]}
          >
            {showLabel ? <Text accessibilityRole="header" style={styles.label}>{label}</Text> : null}
            {scroll ? <ScrollView
              bounces={false}
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps={keyboard ? 'handled' : 'never'}
              showsVerticalScrollIndicator={false}
              style={styles.scroll}
            >
              {children}
            </ScrollView> : children}
          </Animated.View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: light.scrim },
  safeArea: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    width: '100%',
    maxWidth: CARD_WIDTH,
    maxHeight: '70%',
    gap: spacing.xs,
    paddingTop: CARD_PADDING + spacing.xxs,
    paddingHorizontal: CARD_PADDING,
    paddingBottom: CARD_PADDING,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surface,
    // A soft, layered shadow so it floats above the dimmed card beneath. Static: only its view moves.
    boxShadow: [
      { offsetX: 0, offsetY: 2, blurRadius: 6, color: light.shadowNear },
      { offsetX: 0, offsetY: 16, blurRadius: 40, color: light.shadowFar },
    ],
  },
  // Aligned with the rows' content (their 12 inset), 7.36:1 on the card.
  label: {
    ...typography.fieldLabel,
    paddingHorizontal: spacing.sm,
    color: colors.textSecondary,
  },
  scroll: { flexGrow: 0 },
  body: { gap: spacing.xxs },
});
