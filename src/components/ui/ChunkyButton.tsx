import { useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Loader } from '@/components/feedback/Loader';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

// The face sits on a darker lip; pressing pushes the face down onto it.
const LIP = 4;
const FACE_HEIGHT = 52;
/** Compact face: 44 plus the lip is a 48 target, for a pair of actions inside a card. */
const COMPACT_FACE_HEIGHT = 44;

type Variant = 'primary' | 'neutral' | 'onSolid';

const tones = {
  primary: { face: light.solid, lip: light.solidLip, label: light.textOnSolid },
  neutral: { face: light.neutralFace, lip: light.neutralLip, label: light.text },
  /** A white pill on a dark solid surface (the home balance card). */
  onSolid: { face: light.onSolidFace, lip: light.onSolidLip, label: light.onSolidInk },
} as const;
// Busy, not invalid: the button keeps its colour and identity and simply dims. Invalid input is
// reported on press instead of greying the action out, so the user always learns what is missing.
const BUSY_OPACITY = 0.6;

// An icon-only action has no visible label, so it must name itself for screen readers.
type Naming =
  | { label: string; accessibilityLabel?: string }
  | { label?: undefined; accessibilityLabel: string };

type ChunkyButtonProps = Naming & {
  onPress: () => void;
  disabled?: boolean;
  icon?: ReactNode;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  variant?: Variant;
  /** `compact` for a pair of actions inside a card: a 44 face, 20 icon slot, smaller label. */
  size?: 'regular' | 'compact';
};

/**
 * Fully rounded (a pill), face and lip alike.
 *
 * Raised brand action for light surfaces (sign-in, onboarding, confirmations): a solid face over a
 * darker lip, pressed in on touch and sprung back on release, with a bold sentence-case label.
 */
export function ChunkyButton({
  label,
  onPress,
  accessibilityLabel = label,
  disabled = false,
  icon,
  loading = false,
  style,
  variant = 'primary',
  size = 'regular',
}: ChunkyButtonProps) {
  const unavailable = disabled || loading;
  const tone = tones[variant];
  const pressed = useSharedValue(0);
  // Whichever of release or press comes first springs the face back; the other leaves it alone, so
  // a second spring never restarts the rebound halfway through.
  const released = useRef(true);
  const release = () => {
    if (released.current) return;
    released.current = true;
    pressed.set(withSpring(0, motion.pressGooey));
  };

  const faceStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: pressed.get() * LIP }],
  }));

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: unavailable }}
      disabled={unavailable}
      onPress={() => {
        // Release first. Pressable delays `onPressOut` by its minimum press time on a JS timer, so a
        // press whose handler mounts something heavy would hold the face down until that work ends.
        // Starting the spring here hands it to the UI thread before the handler runs.
        release();
        onPress();
      }}
      onPressIn={() => {
        released.current = false;
        pressed.set(withTiming(1, { duration: 70, easing: Easing.out(Easing.quad) }));
      }}
      onPressOut={release}
      style={[styles.hit, unavailable && styles.busy, style]}
    >
      <View style={[styles.lip, { backgroundColor: tone.lip }]} />
      <Animated.View
        style={[
          styles.face,
          { backgroundColor: tone.face },
          variant === 'neutral' && styles.neutralFace,
          size === 'compact' && styles.compactFace,
          faceStyle,
        ]}
      >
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
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: {
    paddingBottom: LIP,
  },
  busy: {
    opacity: BUSY_OPACITY,
  },
  lip: {
    position: 'absolute',
    top: LIP,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.pill,
  },
  face: {
    minHeight: FACE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  compactFace: { minHeight: COMPACT_FACE_HEIGHT, paddingHorizontal: spacing.md, paddingVertical: 0 },
  compactLabel: typography.buttonCompact,
  neutralFace: {
    borderWidth: 1.5,
    borderColor: light.neutralBorder,
  },
  // Wraps rather than truncating at large text sizes; the face grows to fit.
  label: {
    flexShrink: 1,
    textAlign: 'center',
    ...typography.button,
  },
});
