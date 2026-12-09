import * as Haptics from 'expo-haptics';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useDialogMorph, type DialogOrigin } from '@/components/motion/useDialogMorph';
import type { ActionButtonTone } from '@/components/ui/ActionButton';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { PressableScale } from '@/components/ui/PressableScale';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

export type { DialogOrigin } from '@/components/motion/useDialogMorph';

/** The card's resting corner, which the morph eases into from a full round. */
const CARD_RADIUS = radii.lg;
/** The card's lip, as on the position card and the raised buttons. */
const CARD_LIP = dp(4);

/**
 * The app's confirmation, in the app's own materials.
 *
 * It replaces `Alert.alert`, which draws the platform's dialog: on Android a grey slab with teal text
 * buttons. The app uses a consistent appearance for consequential actions.
 *
 * Both actions are real buttons rather than tinted text, so the destructive one can carry the app's red
 * material and the pair can be told apart at a glance instead of by reading them.
 *
 * Given the point it was asked from, it grows out of that control and goes back into it when dismissed;
 * see `useDialogMorph`. Without one it rises in place.
 *
 * Deliberately not a sheet. A sheet is a place you go; a confirmation is a question asked where you
 * already are, and moving the screen for it implies the first is happening.
 */
type ConfirmDialogBody =
  | { readonly children: ReactNode; readonly message?: never }
  | { readonly children?: never; readonly message: string };

type ConfirmDialogProps = ConfirmDialogBody & {
  /**
   * How the two answers sit. `stack`, the default: full width, one over the other, which a long
   * consequential label — "Verify and recover" — needs to stay whole at any text size. `row`: side by side
   * as fully rounded capsules, for a pair of short labels, where a row reads faster than a stack. Both keep
   * the raised material every action in the app is cut from.
   */
  readonly actions?: 'row' | 'stack';
  readonly cancelLabel?: string;
  readonly confirmDisabled?: boolean;
  /** Nothing to go ahead with (an empty state): only the cancel answer shows, full width. */
  readonly hideConfirm?: boolean;
  readonly confirmLabel: string;
  readonly confirmLoading?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  /** Where on screen the dialog was asked from, in window coordinates, to grow out of and go back into. */
  readonly origin?: DialogOrigin | null;
  readonly title: string;
  /** `negative` for an action that destroys something. `accent` for one that is merely consequential. */
  readonly tone?: Extract<ActionButtonTone, 'accent' | 'negative'>;
  readonly visible: boolean;
};

export function ConfirmDialog({
  actions = 'stack',
  cancelLabel = 'Cancel',
  children,
  confirmDisabled = false,
  hideConfirm = false,
  confirmLabel,
  confirmLoading = false,
  message,
  onCancel,
  onConfirm,
  origin = null,
  title,
  tone = 'accent',
  visible,
}: ConfirmDialogProps) {
  const inline = actions === 'row';
  const morph = useDialogMorph({ origin, radius: CARD_RADIUS, visible });
  // Each answer is felt as well as seen: a light tick for backing out, a firmer tap for going ahead, a
  // firmer one again when what goes ahead destroys something. iOS only, as everywhere in the app.
  const requestCancel = () => {
    if (confirmLoading) return;
    if (Platform.OS === 'ios') void Haptics.selectionAsync();
    onCancel();
  };
  const requestConfirm = () => {
    if (confirmDisabled || confirmLoading) return;
    if (Platform.OS === 'ios') {
      void Haptics.impactAsync(tone === 'negative'
        ? Haptics.ImpactFeedbackStyle.Medium
        : Haptics.ImpactFeedbackStyle.Light);
    }
    onConfirm();
  };

  return (
    <Modal
      // The presentation is ours: `animationType` would run a second, unsprung transition underneath
      // this one and the two would fight over the same frames.
      animationType="none"
      onRequestClose={requestCancel}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible={morph.mounted}
    >
      {/* A dialog with a field in it (the name editor) rises above the keyboard instead of under it. */}
      <KeyboardAvoidingView behavior="padding" style={styles.keyboard}>
      <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
        {/* The morph fades this layer from 0 to 1; the dim itself is the app's shared scrim opacity, so the
            screen behind stays visible (never a blackout) and matches every other floating layer. */}
        <Animated.View style={[StyleSheet.absoluteFill, morph.scrimStyle]}>
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim]} />
          {/* Tapping outside cancels, which is the same answer the cancel button gives. A dialog that
              can only be dismissed by reading it is a dialog people learn to dismiss without reading. */}
          <Pressable
            accessibilityLabel={cancelLabel}
            accessibilityRole="button"
            accessibilityState={{ disabled: confirmLoading }}
            disabled={confirmLoading}
            onPress={requestCancel}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <Animated.View
          accessibilityViewIsModal
          onAccessibilityEscape={requestCancel}
          onLayout={morph.onCardLayout}
          style={[styles.card, morph.cardStyle]}
        >
          {/* Everything inside fades on its own layer, late on the way in and early on the way out, so
              the card is only ever seen full of its contents or as a clean shape. */}
          <Animated.View style={[styles.body, morph.contentStyle]}>
            <View style={styles.titleRow}>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              <PressableScale
                accessibilityLabel={`Close ${title}`}
                accessibilityRole="button"
                accessibilityState={{ disabled: confirmLoading }}
                disabled={confirmLoading}
                hitSlop={12}
                onPress={requestCancel}
                // Pinches in, then springs back just past round: the same give the buttons below have.
                pressRebound={0.45}
                pressSpring={motion.pressGooey}
                pressedScale={0.88}
                style={styles.close}
              >
                <CloseIcon />
              </PressableScale>
            </View>
            <View style={styles.content}>
              {message === undefined ? children : (
                <Text selectable style={styles.message}>{message}</Text>
              )}
            </View>
            {/* Both answers squash under the finger and spring back through a small wobble on release,
                the press every raised action in the app gives. The answer still lands on release;
                nothing waits for the wobble. */}
            <View style={[styles.actions, inline && styles.actionsRow]}>
              {/* The app's raised, solid buttons: a plain face on its lip, squashed under the finger. Back in
                  solid grey, the answer in the brand's violet or, when it destroys something, red. */}
              <ChunkyButton
                disabled={confirmLoading}
                label={cancelLabel}
                onPress={requestCancel}
                size={inline ? 'compact' : 'regular'}
                style={inline ? styles.actionInline : styles.action}
                variant="grey"
              />
              {hideConfirm ? null : (
                <ChunkyButton
                  disabled={confirmDisabled}
                  label={confirmLabel}
                  loading={confirmLoading}
                  onPress={requestConfirm}
                  size={inline ? 'compact' : 'regular'}
                  style={inline ? styles.actionInline : styles.action}
                  variant={confirmDisabled ? 'grey' : tone === 'negative' ? 'red' : 'primary'}
                />
              )}
            </View>
          </Animated.View>
        </Animated.View>
      </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function CloseIcon() {
  return (
    <Svg accessibilityElementsHidden height={dp(18)} viewBox="0 0 24 24" width={dp(18)}>
      <Path
        d="M6 6 18 18M18 6 6 18"
        fill="none"
        stroke={colors.textSecondary}
        strokeLinecap="round"
        strokeWidth={2}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  keyboard: { flex: 1 },
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: layout.screenPadding },
  // Its own layer, so the fade never touches the card's opacity: dimming the card as it grew would make
  // it read as a projection rather than as a surface.
  // The app's scrim colour; the morph fades it in.
  scrim: { backgroundColor: light.scrim, opacity: light.scrimOpacity },
  card: {
    width: '100%',
    maxWidth: dp(360),
    maxHeight: '100%',
    flexShrink: 1,
    padding: spacing.xl,
    // Raised like the app's other cards: a grey edge and a deeper lip along its foot, never a flat box.
    borderWidth: 1,
    borderBottomWidth: CARD_LIP,
    borderColor: light.button.neutral.lip,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    // Solid white, never a grey that sinks into the dimmed screen behind it.
    backgroundColor: light.sheet,
  },
  // 8pt grid: 16 between the title, the content and the actions.
  body: { flexShrink: 1, gap: spacing.md },
  titleRow: {
    minHeight: dp(36),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  // Poppins Bold, 16.9:1 on white.
  title: { ...typography.navTitle, flex: 1, color: colors.textPrimary },
  close: {
    width: dp(36),
    height: dp(36),
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    // Solid page grey on the white card, so the control reads as one.
    backgroundColor: colors.surfaceElevated,
  },
  content: { flexShrink: 1 },
  message: { ...typography.bodyCompact, color: colors.textSecondary },
  // Full-width actions survive small screens and large text without shortening a consequential label.
  actions: { gap: spacing.xs, marginTop: spacing.xs },
  action: { width: '100%' },
  // Backing out on the left and going ahead on the right, in equal halves, so neither answer is the
  // bigger target.
  actionsRow: { flexDirection: 'row' },
  // Equal halves at one fixed height, whatever either label measures.
  actionInline: { flex: 1, minWidth: 0 },
});
