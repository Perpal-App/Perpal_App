import { LinearGradient } from 'expo-linear-gradient';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Loader } from '@/components/feedback/Loader';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

// The face sits on a darker lip of the same shape; pressing pushes the face down onto it.
const LIP = 4;
const FACE_HEIGHT = 52;
/** Compact face: 44 plus the lip is a 48 target, for a pair of actions inside a card. */
const COMPACT_FACE_HEIGHT = 44;
const PRESS_IN = { duration: 70, easing: Easing.out(Easing.quad) } as const;

export type ChunkyButtonVariant = 'primary' | 'soft' | 'orange' | 'green' | 'red' | 'blue' | 'neutral' | 'onSolid';

const { button } = light;
const TONES = {
  primary: button.violet,
  orange: button.orange,
  green: button.green,
  soft: button.soft,
  red: button.red,
  blue: button.blue,
  neutral: button.neutral,
  /** A white pill on a dark solid surface (the balance card). */
  onSolid: button.onSolid,
} as const;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// Busy, not invalid: the button keeps its colour and identity and simply dims. Invalid input is
// reported on press instead of greying the action out, so the user always learns what is missing.
const BUSY_OPACITY = 0.6;

// An icon-only action has no visible label, so it must name itself for screen readers.
type Naming =
  | { label: string; accessibilityLabel?: string }
  | { label?: undefined; accessibilityLabel: string };

type ChunkyButtonProps = Naming & {
  onPress: () => void;
  /** What pressing it does, for screen readers, when the label alone does not say. */
  accessibilityHint?: string;
  disabled?: boolean;
  /** Absolute deadline for an action backed by an expiring quote. */
  disabledAtMs?: number | null;
  /** Blocks presses while progress is shown outside the button. */
  interactionLocked?: boolean;
  icon?: ReactNode;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  /** The colour. A task's action takes its icon's colour (send orange, receive green, swap violet). */
  variant?: ChunkyButtonVariant;
  /** `compact` for a pair of actions inside a card: a 44 face, 20 icon slot, smaller label. */
  size?: 'regular' | 'compact';
};

/**
 * The raised action (Duolingo-style depth): a pill face over a lip of the same shape in a deeper
 * step of its colour, read as one solid object rather than a flat chip.
 *
 * - The face shades from its colour to a slightly deeper step at its foot, with a faint sheen across
 *   the top that has cleared before the label starts, so the label keeps its full contrast.
 * - A hairline edge in the lip's colour runs round the face, joining face and lip into one form.
 * - A soft shadow in the lip's hue sits under the lip, so the button rests on the surface instead
 *   of hovering over it. It never changes, so it costs nothing while the face moves.
 * - The face is pushed down onto the lip on touch and springs back on release (transform only).
 *   It releases in `onPress` too, before the handler runs, so heavy work there never holds it down.
 */
export function ChunkyButton({
  label,
  onPress,
  accessibilityLabel = label,
  accessibilityHint,
  disabled = false,
  disabledAtMs = null,
  interactionLocked = false,
  icon,
  loading = false,
  style,
  variant = 'primary',
  size = 'regular',
}: ChunkyButtonProps) {
  const unavailable = disabled || loading;
  const tone = TONES[variant];
  const raised = variant !== 'neutral' && variant !== 'onSolid';
  const reduceMotion = useReducedMotion();
  const pressed = useSharedValue(0);
  // Whichever of release or press comes first springs the face back; the other leaves it alone, so
  // a second spring never restarts the rebound halfway through. A tap shorter than the press-in still
  // finishes going down before it comes back up, so even a quick tap shows a full press.
  const released = useRef(true);
  const release = () => {
    if (released.current) return;
    released.current = true;
    const from = pressed.get();
    pressed.set(from >= 0.95
      ? withSpring(0, motion.pressGooey)
      : withSequence(
          withTiming(1, { ...PRESS_IN, duration: Math.round(PRESS_IN.duration * (1 - from)) }),
          withSpring(0, motion.pressGooey),
        ));
  };
  const faceStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: pressed.get() * LIP }],
  }));
  // The whole button gives a little as the face goes down: transform only, on the UI thread.
  // Held (busy or disabled) dims the whole button on a short fade instead of snapping, so a held
  // action reads as waiting rather than flickering. Opacity only, on the UI thread.
  const dim = useSharedValue(unavailable ? BUSY_OPACITY : 1);
  useLayoutEffect(() => {
    const timeLeft = disabledAtMs === null ? null : disabledAtMs - Date.now();
    if (timeLeft !== null && timeLeft <= 0) {
      dim.set(BUSY_OPACITY);
      return;
    }
    if (unavailable || timeLeft === null) {
      dim.set(withTiming(unavailable ? BUSY_OPACITY : 1, { duration: motion.buttonDimMs }));
      return;
    }

    // A ready quote activates the button immediately and expires with the countdown.
    dim.set(1);
    dim.set(withDelay(timeLeft, withTiming(BUSY_OPACITY, { duration: 0 }), ReduceMotion.Never));
  }, [dim, disabledAtMs, unavailable]);
  const squashStyle = useAnimatedStyle(() => ({
    opacity: dim.get(),
    transform: [{ scale: reduceMotion ? 1 : 1 - pressed.get() * motion.buttonSquash }],
  }));
  const faceHeight = size === 'compact' ? COMPACT_FACE_HEIGHT : FACE_HEIGHT;

  return (
    <AnimatedPressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ busy: loading || interactionLocked, disabled: unavailable || interactionLocked }}
      disabled={unavailable || interactionLocked}
      onPress={() => {
        release();
        if (unavailable || interactionLocked || (disabledAtMs !== null && disabledAtMs <= Date.now())) return;
        onPress();
      }}
      onPressIn={() => {
        released.current = false;
        pressed.set(withTiming(1, PRESS_IN));
      }}
      onPressOut={release}
      style={[styles.hit, style, squashStyle]}
    >
      <View
        style={[
          styles.lip,
          { backgroundColor: tone.lip },
          raised && { boxShadow: [{ offsetX: 0, offsetY: 4, blurRadius: 10, color: tone.shadow }] },
        ]}
      />
      <Animated.View
        style={[
          styles.face,
          { minHeight: faceHeight, borderColor: tone.lip },
          faceStyle,
        ]}
      >
        <LinearGradient
          colors={[tone.face, tone.deep]}
          end={{ x: 0.5, y: 1 }}
          pointerEvents="none"
          start={{ x: 0.5, y: 0 }}
          style={styles.fill}
        />
        {raised ? (
          <LinearGradient
            colors={light.buttonSheen}
            end={{ x: 0.5, y: 0.4 }}
            pointerEvents="none"
            start={{ x: 0.5, y: 0 }}
            style={styles.fill}
          />
        ) : null}
        {loading ? (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Loader color={tone.label} />
          </View>
        ) : (
          <>
            {icon}
            {label ? (
              <Text
                style={[styles.label, size === 'compact' && styles.compactLabel, { color: tone.label }]}
              >
                {label}
              </Text>
            ) : null}
          </>
        )}
      </Animated.View>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  hit: { paddingBottom: LIP },
  lip: {
    position: 'absolute',
    top: LIP,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
  },
  face: {
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
  },
  fill: { ...StyleSheet.absoluteFill },
  label: {
    flexShrink: 1,
    textAlign: 'center',
    ...typography.button,
  },
  compactLabel: typography.buttonCompact,
});
