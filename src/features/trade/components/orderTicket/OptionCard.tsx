import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { MorphView } from '@/components/motion/MorphView';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { colors, interfaceType, motion, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

/** What the card hands its glyph, so every option's mark is drawn at one size and in one ink. */
export type OptionGlyph = { readonly color: string; readonly size: number };

/**
 * The mark on its own, with nothing drawn around it. A point up from a row's usual 23 now that it no longer
 * sits in a disc: bare, it has to hold the row's left edge by itself.
 */
/** The 3D mark at its slot's full size, the slot square so the title starts on a fixed line. */
const GLYPH = dp(30);
const CHEVRON = dp(16);

/**
 * Ceiling on the OS text size in the header. It still scales, but a title, a subtitle and a value share
 * one line's width, so each is a fitted line capped here.
 *
 * Exported for a drawn `value`, which sets its own text and has to stop at the same size as the header
 * around it.
 */
export const OPTION_TEXT_SCALE = 1.15;

/**
 * One of the ticket's options, which opens where it stands.
 *
 * Collapsed, it is a row: its 3D mark, what the option is, a value and a chevron.
 * Tapped, the same card becomes the editor — nothing is pushed over it and nothing slides in from
 * elsewhere. The header stays exactly where it was, its chevron turns to point at what opened, and the
 * body grows out beneath it while the cards around it spring to their new places. Tapping the header again
 * folds it back.
 *
 * The morph is the card's own frame, sprung by `layoutMorph`, with the body clipped to it as it grows — so
 * the editor is uncovered by the card opening rather than fading in on top of a card that has already
 * jumped to size. Everything starts on the frame of the tap.
 *
 * An open card is exactly as tall as its editor. It used to be able to fill whatever height the ticket had
 * spare, with the editor centred in it, and that spare height read as empty bands above and below the
 * editor; the room now stays below the cards, above the ticket's action.
 *
 * The value on the right is what the option currently comes to. A string is set as the header's figure,
 * like leverage's `5×`; anything else is drawn as given, fading in and out as it comes and goes, and is
 * spoken as `valueLabel`. Either way it gives way to the editor while the card is open.
 */
export function OptionCard({
  accessibilityHint,
  children,
  expanded,
  icon,
  onToggle,
  subtitle,
  title,
  value,
  valueLabel,
}: {
  readonly accessibilityHint: string;
  /** The editor, rendered only while the card is open. */
  readonly children: ReactNode;
  readonly expanded: boolean;
  /**
   * Draws the option's mark. The card decides the size and the ink and the caller decides the glyph, so an
   * icon-font glyph and a bundled SVG sit side by side identically.
   */
  readonly icon: (glyph: OptionGlyph) => ReactNode;
  readonly onToggle: () => void;
  /** A short qualifier under the title; omit when the title and value say enough. */
  readonly subtitle?: string;
  readonly title: string;
  readonly value?: string | ReactElement | undefined;
  /** How a drawn `value` is spoken. */
  readonly valueLabel?: string;
}) {
  const reduceMotion = useReducedMotion();
  const open = useSharedValue(expanded ? 1 : 0);

  useEffect(() => {
    open.set(reduceMotion ? (expanded ? 1 : 0) : withSpring(expanded ? 1 : 0, motion.spring));
  }, [expanded, open, reduceMotion]);

  // A quarter turn, on the same spring as everything else — it carries one soft overshoot as it lands.
  const chevronStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${open.value * 90}deg` }] }));
  // The header's value gives way to the editor's own, larger one; clamped because the spring overshoots.
  const valueStyle = useAnimatedStyle(() => ({ opacity: Math.min(Math.max(1 - open.value, 0), 1) }));

  const textValue = typeof value === 'string' ? value : null;
  const drawnValue = value === undefined || typeof value === 'string' ? null : value;
  const spokenValue = textValue ?? (drawnValue === null ? undefined : valueLabel);

  return (
    <MorphView style={styles.card}>
      <PressableScale
        accessibilityHint={expanded ? `Closes ${title.toLowerCase()}` : accessibilityHint}
        accessibilityLabel={[title, spokenValue, subtitle].filter(Boolean).join(', ')}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        // Barely any travel: a full-width row scaling by the app's usual 4% moves its edges several points
        // against the card around it, and reads as the surface flexing.
        pressedScale={0.985}
        style={styles.header}
      >
        {/* The mark alone — no disc, no rim. It is decorative: the header's own label names the option. */}
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.glyph}>
          {icon({ color: colors.textPrimary, size: GLYPH })}
        </View>
        <View style={styles.copy}>
          <FitText maxFontSizeMultiplier={textCap(OPTION_TEXT_SCALE)} minScale={0.8} style={styles.title}>{title}</FitText>
          {subtitle === undefined ? null : (
            <FitText maxFontSizeMultiplier={textCap(OPTION_TEXT_SCALE)} minScale={0.8} style={styles.subtitle}>
              {subtitle}
            </FitText>
          )}
        </View>
        {textValue === null ? null : (
          <Animated.View style={[styles.valueBox, valueStyle]}>
            <FitText maxFontSizeMultiplier={textCap(OPTION_TEXT_SCALE)} minScale={0.8} style={styles.value}>
              {textValue}
            </FitText>
          </Animated.View>
        )}
        {/* Two layers: the outer one fades the value in and out as it comes and goes, and springs its frame
            as it grows or shrinks; the inner one hides it while the card is open. Kept apart so the fade and
            the open state never write the same opacity. */}
        {drawnValue === null ? null : (
          <MorphView fadeIn fadeOut style={styles.drawnValue}>
            <Animated.View style={valueStyle}>{drawnValue}</Animated.View>
          </MorphView>
        )}
        <Animated.View style={[styles.chevron, chevronStyle]}>
          <Ionicons color={colors.textMuted} name="chevron-forward" size={CHEVRON} />
        </Animated.View>
      </PressableScale>

      {/* Mounted and unmounted rather than folded: the body is clipped by the card's own frame, so however it
          arrives or leaves, it can only ever be seen inside the card that is opening or closing around it. */}
      {expanded ? (
        <MorphView fadeIn fadeOut style={styles.body}>{children}</MorphView>
      ) : null}
    </MorphView>
  );
}

const styles = StyleSheet.create({
  // The card is the animated frame, so it carries the rim and the clip itself; a rim on an inner panel
  // would be cut off at the bottom for as long as the frame was still catching up with it.
  // The swap card's flat raised field: no rim, no gradient, the inner 24 squircle.
  card: {
    overflow: 'hidden',
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  // One line, every part on its centre: the mark, the title, the value, the chevron. Its 16 edges are
  // the editor's below, so the stepper's buttons sit under the mark and the chevron.
  header: {
    minHeight: dp(56),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  // `flex: 1` so the copy owns the leftover width and the value sits hard against the chevron.
  glyph: { width: GLYPH, height: GLYPH, alignItems: 'center', justifyContent: 'center' },
  // The copy grows into the leftover width; on a full line the copy and the value give way in
  // proportion, so each scales a little rather than one of them being cut.
  copy: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 1, paddingLeft: spacing.xxs },
  title: { ...typography.optionTitle, color: colors.textPrimary },
  subtitle: { ...interfaceType.caption, color: colors.textMuted },
  valueBox: { flexShrink: 1, minWidth: 0 },
  value: { ...typography.optionValue, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  drawnValue: { flexShrink: 0 },
  body: { gap: spacing.md, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  chevron: { width: GLYPH, alignItems: 'center' },
});
