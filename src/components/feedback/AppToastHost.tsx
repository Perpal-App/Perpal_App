import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Loader } from '@/components/feedback/Loader';
import {
  dismissAppToast,
  readAppToast,
  subscribeAppToast,
  type AppToast,
} from '@/storage/appToast';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/**
 * How long a completed toast stays before it closes itself. Measured from when the
 * toast is up; the entrance and exit are on top of this. Every toast is one short line.
 */
const DISMISS_AFTER_MS = 2_200;
const MARK = dp(18);
const { toast: timing } = motion;
const EXIT_EASING = Easing.in(Easing.cubic);
const NUDGE_TO = 0.92;

type Outcome = AppToast['outcome'];

// Solid fills, each measured with white text: negative 5.80:1, positive 4.94:1, solid 5.30:1.
const FILLS: Readonly<Record<Outcome, string>> = {
  error: light.negative,
  success: light.positive,
  info: light.solid,
};

/**
 * The app's one toast, for every event that raises `showAppToast`.
 *
 * A solid pill in the outcome's colour with a white mark and one sentence. It drops in from the
 * top with a small overshoot and a squash, squeezes when a new message replaces it, and lifts away
 * on a short accelerating curve. Each outcome has its own mark shape, so the state never rests on
 * colour alone. Tap to dismiss early.
 *
 * All motion is transform and opacity on the UI thread. The last toast is kept on screen through
 * its exit and released when the exit completes, so a dismissal never cuts it off mid-frame.
 */
export function AppToastHost() {
  const toast = useSyncExternalStore(subscribeAppToast, readAppToast, readAppToast);
  // The safe-area provider is the root's; this host is mounted beside the screens rather than in one.
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [shown, setShown] = useState<AppToast | null>(toast);
  const shownId = useRef<number | null>(toast?.id ?? null);
  const visible = useSharedValue(toast === null ? 0 : 1);

  const release = useCallback((id: number) => {
    // Only release the toast this exit belonged to; a newer one may have arrived meanwhile.
    if (shownId.current === id && readAppToast() === null) {
      shownId.current = null;
      setShown(null);
    }
  }, []);

  useEffect(() => {
    if (toast === null || toast.pending) return;
    const timer = setTimeout(() => dismissAppToast(toast.id), DISMISS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (toast !== null) {
      const replacing = shownId.current !== null && shownId.current !== toast.id;
      shownId.current = toast.id;
      setShown(toast);
      if (reduceMotion) {
        visible.set(withTiming(1, { duration: timing.exitMs }));
      } else if (replacing && visible.get() > 0.5) {
        visible.set(
          withSequence(
            withTiming(NUDGE_TO, { duration: timing.nudgeMs }),
            withSpring(1, timing.enter),
          ),
        );
      } else {
        visible.set(withSpring(1, timing.enter));
      }
      return;
    }
    const id = shownId.current;
    if (id === null) return;
    visible.set(
      withTiming(0, { duration: timing.exitMs, easing: EXIT_EASING }, (done) => {
        if (done) runOnJS(release)(id);
      }),
    );
  }, [reduceMotion, release, toast, visible]);

  const pillStyle = useAnimatedStyle(() => {
    const v = visible.get();
    if (reduceMotion) return { opacity: v };
    return {
      opacity: Math.min(1, v * 2),
      transform: [
        { translateY: (1 - v) * -timing.drop },
        // Wider than tall on the way in and out: the squash that reads as soft.
        { scaleX: 0.8 + 0.2 * v },
        { scaleY: 0.7 + 0.3 * v },
      ],
    };
  });

  return (
    <View pointerEvents="box-none" style={[styles.host, { paddingTop: insets.top + spacing.xs }]}>
      {shown === null ? null : (
        <Animated.View
          accessibilityElementsHidden={toast === null}
          importantForAccessibility={toast === null ? 'no-hide-descendants' : 'auto'}
          pointerEvents={toast === null ? 'none' : 'box-none'}
          style={[styles.presence, pillStyle]}
        >
          <View
            accessibilityLiveRegion={shown.outcome === 'error' ? 'assertive' : 'polite'}
            {...(shown.outcome === 'error' ? { accessibilityRole: 'alert' as const } : {})}
          >
            <Pressable
              accessibilityHint={shown.pending ? undefined : 'Dismisses this message'}
              accessibilityLabel={shown.message}
              accessibilityRole={shown.pending ? 'progressbar' : 'button'}
              accessibilityState={shown.pending ? { busy: true } : undefined}
              disabled={shown.pending}
              onPress={() => dismissAppToast(shown.id)}
              style={[styles.pill, { backgroundColor: FILLS[shown.outcome] }]}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                style={styles.mark}
              >
                {shown.pending
                  ? <Loader color={light.textOnSolid} size={MARK} />
                  : <ToastMark outcome={shown.outcome} />}
              </View>
              <Text ellipsizeMode="tail" numberOfLines={2} style={styles.message}>{shown.message}</Text>
            </Pressable>
          </View>
        </Animated.View>
      )}
    </View>
  );
}

/** White marks on the 3–21 grid: a tick, an alert disc, and an info disc differ by shape. */
function ToastMark({ outcome }: { readonly outcome: Outcome }) {
  if (outcome === 'success') {
    return (
      <Svg height={MARK} viewBox="0 0 24 24" width={MARK}>
        <Path
          d="M4 12.25 9.5 17.5 20 6.5"
          fill="none"
          stroke={light.textOnSolid}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2.8}
        />
      </Svg>
    );
  }
  return (
    <Svg height={MARK} viewBox="0 0 24 24" width={MARK}>
      <Path
        d={
          'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 1 0 0-17Z' +
          (outcome === 'error'
            ? 'M12 7.9a1.05 1.05 0 0 1 1.05 1.05v3.5a1.05 1.05 0 0 1-2.1 0V8.95A1.05 1.05 0 0 1 12 7.9Z' +
              'M10.85 16.15a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0-2.3 0Z'
            : 'M12 16.1a1.05 1.05 0 0 1-1.05-1.05v-3.5a1.05 1.05 0 0 1 2.1 0v3.5A1.05 1.05 0 0 1 12 16.1Z' +
              'M10.85 7.85a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0-2.3 0Z')
        }
        fill={light.textOnSolid}
        fillRule="evenodd"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
    alignItems: 'center',
    paddingHorizontal: spacing.md,
  },
  presence: {
    maxWidth: dp(400),
    transformOrigin: 'top',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: dp(44),
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    // One line, so a full pill.
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    boxShadow: [
      { offsetX: 0, offsetY: 2, blurRadius: 4, color: light.shadowNear },
      { offsetX: 0, offsetY: 8, blurRadius: 20, color: light.shadowFar },
    ],
  },
  mark: { width: MARK, height: MARK, flexShrink: 0 },
  // One line at default text size (`TOAST_MESSAGE_LIMIT`); wraps rather than cuts at larger sizes.
  message: { ...typography.toast, flexShrink: 1, minWidth: 0, color: light.textOnSolid },
});
