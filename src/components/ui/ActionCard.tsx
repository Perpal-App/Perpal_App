import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { AppToastHost } from '@/components/feedback/AppToastHost';
import { colors, layout, light, motion, spacing, typography } from '@/theme/tokens';

/**
 * Card geometry on the 8-point grid. Radii are concentric: an element inside the card's padding
 * uses `INNER_RADIUS`, the card's radius minus its padding, so the corners stay parallel.
 */
const CARD_RADIUS = 40;
const CARD_PADDING = spacing.xl; // 24, on every side and for the header, so all edges align
export const ACTION_CARD_INNER_RADIUS = CARD_RADIUS - CARD_PADDING; // 16
const CARD_MARGIN = spacing.xs; // 8
const CLOSE_SIZE = 40;
const OPEN = { duration: motion.actionCard.openMs, easing: Easing.bezier(0.22, 1, 0.36, 1) } as const;
const CLOSE = { duration: motion.actionCard.closeMs, easing: Easing.bezier(0.4, 0, 1, 1) } as const;

/**
 * A floating card for a short task (receive, swap, withdraw) that opens over the current screen
 * instead of navigating to a new one. It rises from the bottom edge on the UI thread, sizes to its
 * content, and scrolls only when the content is taller than the space left by the safe area and the
 * keyboard. Tapping the scrim or the close button dismisses it; it stays mounted until its exit has
 * finished.
 *
 * It is a native modal, a separate layout root, so it applies the safe area at its own boundary.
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
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.set(withTiming(1, reduceMotion ? { duration: 120 } : OPEN));
      return;
    }
    progress.set(
      withTiming(0, reduceMotion ? { duration: 120 } : CLOSE, (done) => {
        if (done) runOnJS(setMounted)(false);
      }),
    );
  }, [progress, reduceMotion, visible]);

  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.get() * 0.4 }));
  const cardStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, progress.get() * 2),
    transform: [{ translateY: reduceMotion ? 0 : (1 - progress.get()) * motion.actionCard.travel }],
  }));

  return (
    <Modal animationType="none" onRequestClose={onClose} statusBarTranslucent transparent visible={mounted}>
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]} />
        <Pressable
          accessibilityLabel={`Close ${title}`}
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView edges={['top', 'bottom']} pointerEvents="box-none" style={styles.fill}>
          <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={styles.anchor}>
            <Animated.View accessibilityViewIsModal style={[styles.card, cardStyle]}>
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
        <AppToastHost />
      </GestureHandlerRootView>
    </Modal>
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
