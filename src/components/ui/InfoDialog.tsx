import * as Haptics from 'expo-haptics';
import type { ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useDialogMorph, type DialogOrigin } from '@/components/motion/useDialogMorph';
import { PressableScale } from '@/components/ui/PressableScale';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const CARD_RADIUS = radii.lg;

/**
 * A card that shows something in full and asks nothing: a title, an X to close, and its content, which
 * scrolls if it runs long. It grows out of the point it was opened from and goes back into it on close,
 * the way the notifications grow from the bell (`useDialogMorph`); tapping outside or Android back also
 * closes it. Transform, opacity and a corner radius on the UI thread; in place under reduce motion.
 */
export function InfoDialog({ children, onClose, origin = null, title, visible }: {
  readonly children: ReactNode;
  readonly onClose: () => void;
  /** Where on screen it was opened from, in window coordinates. */
  readonly origin?: DialogOrigin | null;
  readonly title: string;
  readonly visible: boolean;
}) {
  const morph = useDialogMorph({ origin, radius: CARD_RADIUS, visible });
  const close = () => {
    if (Platform.OS === 'ios') void Haptics.selectionAsync();
    onClose();
  };
  return (
    <Modal
      animationType="none"
      onRequestClose={close}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible={morph.mounted}
    >
      <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, morph.scrimStyle]}>
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim]} />
          <Pressable accessibilityLabel={`Close ${title}`} accessibilityRole="button" onPress={close} style={StyleSheet.absoluteFill} />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          onAccessibilityEscape={close}
          onLayout={morph.onCardLayout}
          style={[styles.card, morph.cardStyle]}
        >
          <Animated.View style={[styles.body, morph.contentStyle]}>
            <View style={styles.titleRow}>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              <PressableScale
                accessibilityLabel={`Close ${title}`}
                accessibilityRole="button"
                hitSlop={12}
                onPress={close}
                pressRebound={0.45}
                pressSpring={motion.pressGooey}
                pressedScale={0.88}
                style={styles.close}
              >
                <Svg accessibilityElementsHidden height={dp(18)} viewBox="0 0 24 24" width={dp(18)}>
                  <Path d="M6 6 18 18M18 6 6 18" fill="none" stroke={colors.textSecondary} strokeLinecap="round" strokeWidth={2} />
                </Svg>
              </PressableScale>
            </View>
            <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>{children}</ScrollView>
          </Animated.View>
        </Animated.View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: layout.screenPadding },
  // The app's shared dim, never a blackout.
  scrim: { backgroundColor: light.scrim, opacity: light.scrimOpacity },
  // Solid white, never a grey that sinks into the dimmed screen behind it.
  card: {
    width: '100%',
    maxWidth: dp(380),
    maxHeight: '100%',
    flexShrink: 1,
    padding: spacing.xl,
    // Raised like the app's other cards: a grey edge and a deeper lip along its foot.
    borderWidth: 1,
    borderBottomWidth: 4,
    borderColor: light.button.neutral.lip,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  body: { flexShrink: 1, gap: spacing.md },
  titleRow: { minHeight: dp(36), flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // Poppins Bold 20, 16.9:1 on white.
  title: { ...typography.navTitle, flex: 1, color: colors.textPrimary },
  // A solid page-grey disc on the white card, so the control reads as one.
  close: {
    width: dp(36),
    height: dp(36),
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingBottom: spacing.xxs },
});
