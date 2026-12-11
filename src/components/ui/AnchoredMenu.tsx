import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { colors, interfaceType, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { FitText } from '@/components/ui/FitText';
import { dp, textCap } from '@/theme/density';

/**
 * Where the menu sits, resolved by the caller from its own control.
 *
 * Everything is in window coordinates, which is the space `measureInWindow` reports and the space a
 * `Modal` draws in. `offset` is measured from the window's top edge.
 */
export type MenuAnchor = {
  /** The menu's own left edge. */
  readonly left: number;
  /** The menu's own width, so the caller can size it to the control it belongs to. */
  readonly width: number;
  /** Preferred distance from the window's top to the menu's top edge. */
  readonly offset: number;
};

export type MenuOption<Id extends string> = {
  readonly id: Id;
  readonly label: string;
  /** Muted text on the right, before the tick: a balance, a count, whatever qualifies the option. */
  readonly detail?: string;
};

/**
 * Default width, for a menu whose control is narrower than its longest option.
 *
 * 196 rather than the 224 this was. Measured against the bundled Poppins, the longest option any
 * caller on the default carries is "Wallet transfers" at 110pt, which with the row's padding, gap and
 * tick needs 170pt — the old default was 54pt of empty card, and a dropdown that is visibly wider than
 * anything in it reads as detached from the control it belongs to. 196 keeps 26pt of slack, so the
 * label only ellipsises past about a 1.2x text setting, and it has `flexShrink` for that case.
 */
export const MENU_WIDTH = dp(196);

/** How far from the control the menu sits. Enough to read as detached, not as floating. */
const ANCHOR_GAP = dp(6);

const { menu } = motion;
const CLOSE = { duration: menu.closeMs, easing: Easing.in(Easing.cubic) } as const;
const TICK = dp(18);

/**
 * A menu that unfolds out of the control that opened it.
 *
 * Scaling from the corner nearest the control is what supplies the connection: the card reads as the
 * button unfolding rather than as a new surface arriving.
 *
 * It opens the way iOS menus pop: the card grows out of the control's corner on a duration-based spring
 * with a breath of settle (`motion.menu.open`) while a light scrim fades in, and its rows settle in one
 * after another as it lands. It closes quicker, on an ease-in, shrinking only a little and fading with
 * its rows together, so leaving never reads as the opening played backwards. Transform and opacity
 * only, on the UI thread.
 *
 * It lives in a `Modal` because it has to draw over the scroll view it sits in and take touches
 * outside itself. That means window coordinates, which is why the caller measures rather than the
 * menu positioning itself relative to a parent.
 *
 * The menu opens below its control and shifts up when it would otherwise overflow the window.
 *
 * That adaptation is a shrinkable strut above the card rather than a comparison, which is what lets it
 * happen without measuring the viewport, without a layout pass to read a height back, and without the
 * frame of wrong placement that a measure-then-reposition would show on first open. See `styles.lead`.
 *
 * Generic over the option id so a caller filtering by a union gets that union back in `onSelect`
 * instead of a bare `string` it has to widen a `useState` to accept.
 */
export function AnchoredMenu<Id extends string>({
  anchor,
  face = 'brand',
  onClose,
  onSelect,
  options,
  selected,
  title,
  visible,
}: {
  readonly anchor: MenuAnchor | null;
  /**
   * The face its words are set in: `brand`, the default, or `interface` — the system face, in sentence
   * case — for a menu raised from a screen set entirely in that one.
   */
  readonly face?: 'brand' | 'interface';
  readonly onClose: () => void;
  readonly onSelect: (id: Id) => void;
  readonly options: readonly MenuOption<Id>[];
  readonly selected: Id;
  /** A quiet sentence-case label above the options. Omit for a menu whose purpose its control already states. */
  readonly title?: string;
  readonly visible: boolean;
}) {
  const plain = face === 'interface';
  // Read here rather than taken from a screen, for the same reason the toast host and the tab bar read
  // them: this draws inside a `statusBarTranslucent` Modal, outside `AppScreen` entirely, so there is
  // no safe area above it to inherit. They are used only to keep the card off the system bars — no
  // height is derived from them.
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  // `mounted` keeps the modal in the tree; `progress` is how far open the card is. A dismissal has to
  // finish travelling before the modal can unmount, so one boolean cannot express both.
  const [mounted, setMounted] = useState(false);
  // `progress` is how far open the card is; `leaving` picks the exit's look (a little shrink and a
  // fade) over the entrance's (growing out of the control's corner), so the two are not one movement
  // run backwards: it opens on a spring with a breath of settle and closes quicker on an ease-in.
  const progress = useSharedValue(0);
  const leaving = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      leaving.set(0);
      progress.set(reduceMotion ? 1 : withSpring(1, menu.open));
      return;
    }
    if (reduceMotion) {
      progress.set(0);
      setMounted(false);
      return;
    }
    leaving.set(1);
    progress.set(withTiming(0, CLOSE, (finished) => {
      'worklet';
      if (finished === true) runOnJS(setMounted)(false);
    }));
  }, [leaving, progress, reduceMotion, visible]);

  const cardStyle = useAnimatedStyle(() => {
    const p = progress.get();
    const from = leaving.get() === 1 ? menu.leaveScale : menu.fromScale;
    return {
      opacity: interpolate(p, [0, 0.25, 1], [0, 1, 1], Extrapolation.CLAMP),
      transform: [{ scale: from + (1 - from) * p }],
    };
  });

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: Math.min(Math.max(progress.get(), 0), 1) * light.scrimOpacity,
  }));

  if (anchor === null) return null;

  return (
    <Modal
      // The presentation is ours: `animationType` would run a second, unsprung transition underneath
      // this one and the two would fight over the same frames.
      animationType="none"
      onRequestClose={onClose}
      // Aligns the modal's coordinate space with the window coordinates the anchor was measured in.
      // Without it Android offsets the modal by the status bar and the menu hangs too low.
      statusBarTranslucent
      transparent
      visible={mounted}
    >
      <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]}>
        <Pressable
          accessibilityLabel="Close menu"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <View
        pointerEvents="box-none"
        style={[styles.layer, { paddingBottom: insets.bottom + spacing.sm }]}
      >
        {/* The strut that holds the card under its control, and gives way when the card would not fit.
            It wants to be exactly as tall as the gap between the window's top and the control's lower
            edge, which puts the card directly below the button. When the two together are taller than
            the layer, the deficit has to come out of one of them, and this is the one that yields —
            so the card slides up by precisely the overflow and keeps every option.
            Adaptive, with no measurement and no state: nothing here compares a card height to a
            screen height, Yoga just resolves an over-constrained column. */}
        <View pointerEvents="none" style={[styles.lead, { height: anchor.offset }]} />

        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.card,
            { marginLeft: anchor.left, width: anchor.width },
            cardStyle,
          ]}
        >
          <View style={styles.content}>
            {title === undefined ? null : (
              <Text accessibilityRole="header" style={[styles.title, plain && styles.titlePlain]}>{title}</Text>
            )}
            {/* Sizes to its options and scrolls only if the card was still capped after repositioning.
                With `flexShrink` and no `flexGrow` a menu of four is the height of four; it never
                claims the room left over below its control. */}
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              style={styles.scroller}
            >
              {options.map((option, index) => (
                <MenuRow
                  checked={option.id === selected}
                  index={index}
                  key={option.id}
                  leaving={leaving}
                  onPress={() => onSelect(option.id)}
                  option={option}
                  plain={plain}
                  progress={progress}
                />
              ))}
            </ScrollView>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

/**
 * One option. The chosen one sits on a violet state layer (12% over the card) with its label in the
 * accent and a tick; every row reserves the tick's slot, so the qualifiers line up down the right.
 * Rows settle in on opening, each a little after the one above it (opacity and a few points of rise),
 * and all leave together.
 */
function MenuRow<Id extends string>({ checked, index, leaving, onPress, option, plain, progress }: {
  readonly checked: boolean;
  readonly index: number;
  readonly leaving: SharedValue<number>;
  readonly onPress: () => void;
  readonly option: MenuOption<Id>;
  readonly plain: boolean;
  readonly progress: SharedValue<number>;
}) {
  const start = 0.2 + index * menu.rowLag;
  const rowStyle = useAnimatedStyle(() => {
    const p = progress.get();
    if (leaving.get() === 1) return { opacity: interpolate(p, [0.4, 1], [0, 1], Extrapolation.CLAMP), transform: [{ translateY: 0 }] };
    const shown = interpolate(p, [start, start + 0.45], [0, 1], Extrapolation.CLAMP);
    return { opacity: shown, transform: [{ translateY: (1 - shown) * 6 }] };
  });
  return (
    <Animated.View style={rowStyle}>
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked }}
        onPress={onPress}
        style={({ pressed }) => [styles.option, checked && styles.optionChecked, pressed && !checked && styles.pressed]}
      >
        {/* The name takes the row's room; the qualifier is a figure and shrinks a little rather than cut. */}
        <FitText
          containerStyle={styles.labelBox}
          maxFontSizeMultiplier={textCap(1.15)}
          minScale={0.8}
          style={[styles.label, plain && styles.labelPlain, checked && styles.labelChecked]}
        >
          {option.label}
        </FitText>
        {option.detail === undefined ? null : (
          <FitText
            containerStyle={styles.detailBox}
            maxFontSizeMultiplier={textCap(1.15)}
            minScale={0.8}
            style={[styles.detail, plain && styles.detailPlain, checked && styles.detailChecked]}
          >
            {option.detail}
          </FitText>
        )}
        <View style={styles.tickSlot}>{checked ? <TickGlyph /> : null}</View>
      </Pressable>
    </Animated.View>
  );
}

/**
 * Hangs the menu under a control, right-aligned to it.
 *
 * `width` defaults to the wider card, for a control too narrow to carry its own options. Pass the
 * control's measured width — clamped to something the options fit in — when the two should match; a
 * wide card under a narrow button is what makes a dropdown look detached from the thing it belongs to.
 *
 * It can never overflow to the right: the card's right edge is the control's right edge, and that is
 * on screen by definition. The left edge is clamped for the case where the card is wider.
 *
 * `offset` is where the card would *prefer* to sit, not where it will end up. The menu treats it as a
 * preference and lifts the card when there is not room below, so this can be called for a control at
 * any scroll position without the caller checking anything.
 */
export function anchorBelow(
  x: number,
  y: number,
  width: number,
  height: number,
  menuWidth: number = MENU_WIDTH,
): MenuAnchor {
  return {
    left: Math.max(x + width - menuWidth, spacing.sm),
    offset: y + height + ANCHOR_GAP,
    width: menuWidth,
  };
}

/** Round caps and joins, so a heavy tick does not end in two hard points. */
function TickGlyph() {
  return (
    <Svg height={TICK} viewBox="0 0 24 24" width={TICK}>
      <Path
        d="M5 12.6 9.7 17.3 19 8"
        fill="none"
        stroke={light.link}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2.4}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  // The app's scrim, faded to `scrimOpacity` by the animated style: a light dim, not a blackout.
  backdrop: { backgroundColor: light.scrim },
  // Anchored to the window and full width, so the card's own margin places it horizontally while the
  // layer's own edges decide how much room it has vertically.
  layer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    left: 0,
    alignItems: 'flex-start',
  },
  // Shrinks far more readily than the card, so the card moves up before it ever shrinks.
  lead: { flexShrink: 1000 },
  // A white floating card: the inner 24 corner as a squircle, a layered soft shadow instead of a hard
  // edge, and a faint hairline so it holds its shape over the dim. Grown from the top-right corner,
  // where its control is.
  card: {
    flexShrink: 1,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: colors.surface,
    boxShadow: [
      { offsetX: 0, offsetY: 2, blurRadius: 6, color: light.shadowNear },
      { offsetX: 0, offsetY: 12, blurRadius: 28, color: light.shadowFar },
    ],
    transformOrigin: 'top right',
  },
  content: { flexShrink: 1, padding: spacing.xs, gap: dp(2) },
  scroller: { flexGrow: 0, flexShrink: 1 },
  // Sentence case, quiet: what the choice is.
  title: {
    ...interfaceType.caption,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xxs,
    paddingBottom: spacing.xxs,
    color: colors.textSecondary,
  },
  // 44pt rows on the card's 8pt inner padding, each a rounded pill so the chosen one's layer has
  // somewhere to sit; no rules between them (they are one group).
  option: {
    minHeight: dp(44),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    borderCurve: 'continuous',
  },
  // Violet at 12% over white; violet11 on it 5.61:1.
  optionChecked: { backgroundColor: light.chipPressedFill },
  pressed: { backgroundColor: colors.surfaceElevated },
  // 16.8:1 on the card; the chosen label in violet11, semibold.
  labelBox: { flex: 1, alignSelf: 'center' },
  label: { ...typography.label, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  labelChecked: { color: light.link },
  // 4.8:1 on the card.
  // Its own width, never yielding to the label, but at most half the row, where it shrinks to fit.
  detailBox: { flexShrink: 0, maxWidth: '50%', alignSelf: 'center' },
  detail: { ...typography.caption, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  detailChecked: { color: light.link },
  tickSlot: { width: TICK, height: TICK, flexShrink: 0 },
  titlePlain: { ...interfaceType.overline, letterSpacing: 0 },
  labelPlain: interfaceType.figureStrong,
  detailPlain: interfaceType.figureCaption,
});
