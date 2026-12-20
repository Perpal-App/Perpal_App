import * as Haptics from 'expo-haptics';
import {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useState,
} from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { OBJECT3D_OPTICAL_LIFT } from '@/assets/svg/icons3d/Object3D';
import { ACTION_LIP, ACTION_SIZE } from '@/navigation/tabs/tabBarGeometry';
import { layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { FitText } from '@/components/ui/FitText';
import { dp, textCap } from '@/theme/density';

const { tabBar } = motion;
const { menu } = tabBar;
// Standard curve for the shrink: it leaves without a lurch and slows as it reaches the button.
const CLOSE = { duration: menu.closeMs, easing: Easing.bezier(0.3, 0, 0.2, 1) } as const;
const SCRIM_IN = { duration: motion.scrim.inMs, easing: Easing.out(Easing.quad) } as const;
const SCRIM_OUT = { duration: motion.scrim.outMs, easing: Easing.out(Easing.quad) } as const;
const REDUCED = { duration: 120 } as const;
/** Gap between the card's bottom edge and the action button's face. */
const CARD_GAP = spacing.sm;
/**
 * Where the button's centre sits relative to the card's bottom-right corner: half a button in from
 * the right, and the gap plus half a button below. The card grows out of this point.
 */
const ORIGIN_X = -ACTION_SIZE / 2;
const ORIGIN_Y = CARD_GAP + ACTION_SIZE / 2;
const PRESS_IN = { duration: 60, easing: Easing.out(Easing.quad) } as const;
const ICON = dp(40);
/** Wide enough for the longest label (`Perps Arena`) on one line beside its icon at the default text size. */
const CARD_MIN_WIDTH = dp(256);
const PLUS_BAR = dp(4);
const PLUS_LENGTH = dp(24);

export type QuickAction = 'receive' | 'swap' | 'withdraw' | 'price-alerts' | 'perps-arena';
export type QuickActionsHandle = { close: () => void };

// 3D objects with no container (perpal-icons): the slot is the icon's own size.
const ACTIONS: readonly { id: QuickAction; label: string; icon: Icon3DName }[] = [
  { id: 'receive', label: 'Receive', icon: 'receive' },
  { id: 'swap', label: 'Swap', icon: 'swap' },
  { id: 'withdraw', label: 'Withdraw', icon: 'withdraw' },
  { id: 'price-alerts', label: 'Price alerts', icon: 'bell' },
  { id: 'perps-arena', label: 'Perps Arena', icon: 'trophy' },
];

/**
 * The quick-action button and its menu, as one self-contained layer over the tab bar.
 *
 * The menu is a container morph out of the button, the way an iOS menu grows from its control. The
 * card grows out from behind the button: a circle the button's size, in the card's own colour, that
 * stretches into the rounded card, and the rows fade in once the shape has mostly opened. Closing
 * runs it backwards: the rows go first, then the shape shrinks back behind the button. The button is
 * drawn above the shape, so the start and end of the morph are hidden by it and nothing violet moves.
 * The scrim has its own ease-out curve (`motion.scrim`), so it dims smoothly instead of flashing.
 *
 * Built for a steady 60 fps:
 * - One shared value drives the shape, the rows, and the plus; another drives the scrim. Both start
 *   inside the press handler, on the same frame as the tap, before React re-renders anything.
 * - Everything is always mounted, and the card's size is measured once on layout into shared values,
 *   so the morph is computed on the UI thread with no render and no layout.
 * - The shape is one childless view: its scale, corner, and colour change each frame, which redraws a
 *   single rounded rectangle. The rows are a separate layer, rasterised once (`renderToHardwareTexture
 *   Android`, `shouldRasterizeIOS`), that only fades and scales slightly as a bitmap.
 * - The button's press releases in `onPress`, before the menu opens. Pressable holds `onPressOut`
 *   for its 130 ms minimum press time, which kept the face pushed down and made a tap feel heavy.
 */
export const QuickActions = memo(
  forwardRef<QuickActionsHandle, {
    readonly bottom: number;
    readonly right: number;
    readonly onAction: (action: QuickAction) => void;
  }>(function QuickActions({ bottom, right, onAction }, ref) {
    const reduceMotion = useReducedMotion();
    const { width, height } = useWindowDimensions();
    const { top } = useSafeAreaInsets();
    const maxWidth = Math.max(layout.minTouchTarget, width - right - spacing.md);
    const maxHeight = Math.max(layout.minTouchTarget, height - top - bottom - ACTION_SIZE - ACTION_LIP - CARD_GAP - spacing.xs);
    const [open, setOpen] = useState(false);
    const progress = useSharedValue(0);
    const dim = useSharedValue(0);
    const pressed = useSharedValue(0);
    const cardWidth = useSharedValue(0);
    const cardHeight = useSharedValue(0);
    // 1 while the menu hands over to an action card: it fades out in place instead of shrinking back.
    const handingOff = useSharedValue(0);

    const animateTo = useCallback(
      (next: boolean, handoff = false) => {
        handingOff.set(!next && handoff ? 1 : 0);
        if (reduceMotion) progress.set(withTiming(next ? 1 : 0, REDUCED));
        else progress.set(next ? withSpring(1, menu.open) : withTiming(0, CLOSE));
        // Handing over to an action card, whose scrim fades in on `SCRIM_IN`: this one fades out on
        // the same curve and duration, so the two sum to a near-constant dim instead of dipping.
        dim.set(withTiming(next ? 1 : 0, next || handoff ? SCRIM_IN : SCRIM_OUT));
        setOpen(next);
      },
      [dim, handingOff, progress, reduceMotion],
    );
    const measureCard = useCallback(
      ({ nativeEvent }: LayoutChangeEvent) => {
        cardWidth.set(nativeEvent.layout.width);
        cardHeight.set(nativeEvent.layout.height);
      },
      [cardHeight, cardWidth],
    );
    const close = useCallback(() => {
      if (progress.get() > 0 || open) animateTo(false);
    }, [animateTo, open, progress]);
    useImperativeHandle(ref, () => ({ close }), [close]);

    const release = useCallback(() => {
      pressed.set(withSpring(0, tabBar.press));
    }, [pressed]);
    const toggle = useCallback(() => {
      release();
      animateTo(!open);
      if (Platform.OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }, [animateTo, open, release]);
    const choose = useCallback(
      (action: QuickAction) => {
        animateTo(false, true);
        // The card's content is a large tree to build (a swap form, balances). Opening it on the tap's own
        // frame stalled the menu's first frames out and the card's first frames in; one frame later the
        // menu's fade is already running on the UI thread and the card mounts behind it.
        requestAnimationFrame(() => onAction(action));
      },
      [animateTo, onAction],
    );

    const scrimStyle = useAnimatedStyle(() => ({ opacity: dim.get() * light.scrimOpacity }));
    // The shape: starts at the button's size and circle, centred behind the button, in the card's own
    // colour throughout (never the button's violet, which read as purple frames spreading), and
    // grows about the card's bottom-right corner to the card. Scale and offset change linearly
    // together, so its centre travels a straight line from the button to the card's place.
    const shapeStyle = useAnimatedStyle(() => {
      const p = progress.get();
      const w = cardWidth.get();
      const h = cardHeight.get();
      if (reduceMotion || w === 0) return { opacity: reduceMotion ? p : 0 };
      // Handing over to a card: the menu stays its size and fades, an iOS menu dismissing on a choice.
      // One opacity on a still shape, so a frame the card's mount takes cannot make it stutter.
      if (handingOff.get() === 1) {
        return {
          opacity: p,
          borderRadius: radii.panel,
          transform: [{ translateX: 0 }, { translateY: 0 }, { scaleX: 1 }, { scaleY: 1 }],
        };
      }
      const fromX = ACTION_SIZE / w;
      const fromY = ACTION_SIZE / h;
      const rest = 1 - p;
      return {
        // Hidden only at rest, where it sits exactly behind the button and must not peek out
        // when the pressed face drops onto its lip.
        opacity: interpolate(p, [0, 0.04], [0, 1], Extrapolation.CLAMP),
        // A circle at the button's size, rounding to the card's corner as it opens.
        borderRadius: interpolate(p, [0, 1], [Math.min(w, h) / 2, radii.panel]),
        transform: [
          { translateX: rest * (ORIGIN_X + (w * fromX) / 2) },
          { translateY: rest * (ORIGIN_Y + (h * fromY) / 2) },
          { scaleX: fromX + (1 - fromX) * p },
          { scaleY: fromY + (1 - fromY) * p },
        ],
      };
    });
    // The rows: in once the shape is mostly open, out first when it closes.
    const rowsStyle = useAnimatedStyle(() => {
      const p = progress.get();
      if (reduceMotion) return { opacity: p };
      if (handingOff.get() === 1) return { opacity: p, transform: [{ scale: 1 }] };
      return {
        opacity: interpolate(p, [0.45, 0.85], [0, 1], Extrapolation.CLAMP),
        transform: [{ scale: interpolate(p, [0.3, 1], [menu.rowsFromScale, 1], Extrapolation.CLAMP) }],
      };
    });
    const iconStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${progress.get() * 45}deg` }] }));
    const faceStyle = useAnimatedStyle(() => ({ transform: [{ translateY: pressed.get() * ACTION_LIP }] }));

    return (
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <Pressable
          accessibilityElementsHidden={!open}
          accessibilityLabel="Close quick actions"
          accessibilityRole="button"
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
          onPress={close}
          pointerEvents={open ? 'auto' : 'none'}
          style={StyleSheet.absoluteFill}
        >
          <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]} />
        </Pressable>
        <View pointerEvents="box-none" style={[styles.anchor, { bottom, right }]}>
          <View
            accessibilityElementsHidden={!open}
            accessibilityViewIsModal={open}
            importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
            onLayout={measureCard}
            pointerEvents={open ? 'auto' : 'none'}
            style={[styles.card, { minWidth: Math.min(CARD_MIN_WIDTH, maxWidth), maxWidth }]}
          >
            <Animated.View pointerEvents="none" style={[styles.shape, shapeStyle]} />
            <Animated.View
              renderToHardwareTextureAndroid
              shouldRasterizeIOS
              style={[styles.rows, rowsStyle]}
            >
              <ScrollView bounces={false} contentContainerStyle={styles.rowContent} style={{ maxHeight }}>
                {ACTIONS.map((action) => (
                  <ActionRow
                    key={action.id}
                    action={action.id}
                    icon={action.icon}
                    label={action.label}
                    onChoose={choose}
                  />
                ))}
              </ScrollView>
            </Animated.View>
          </View>
          <Pressable
            accessibilityLabel={open ? 'Close quick actions' : 'Quick actions'}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={toggle}
            onPressIn={() => pressed.set(withTiming(1, PRESS_IN))}
            onPressOut={release}
            style={styles.action}
          >
            <View style={styles.actionLip} />
            <Animated.View style={[styles.actionFace, faceStyle]}>
              <Animated.View style={[styles.plus, iconStyle]}>
                <View style={styles.plusBar} />
                <View style={[styles.plusBar, styles.plusBarVertical]} />
              </Animated.View>
            </Animated.View>
          </Pressable>
        </View>
      </View>
    );
  }),
);

/** One static row: no animation of its own, so the card's texture stays valid while it moves. */
const ActionRow = memo(function ActionRow({
  action,
  icon,
  label,
  onChoose,
}: {
  readonly action: QuickAction;
  readonly icon: Icon3DName;
  readonly label: string;
  readonly onChoose: (action: QuickAction) => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => onChoose(action)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.rowIcon}>
        <Icon3D name={icon} size={ICON} />
      </View>
      {/* One line always: shrinks a little at large text sizes before it would ever wrap. */}
      <FitText containerStyle={styles.rowLabelBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.rowLabel}>
        {label}
      </FitText>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  scrim: { backgroundColor: light.scrim },
  anchor: { position: 'absolute', alignItems: 'flex-end' },
  // The card only positions and sizes the menu; the shape behind the rows draws it. No shadow: it
  // would be redrawn on every frame of the morph. A hairline border and the scrim separate it.
  card: {
    position: 'absolute',
    right: 0,
    bottom: ACTION_SIZE + ACTION_LIP + CARD_GAP,
  },
  shape: {
    ...StyleSheet.absoluteFill,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: light.tabBarBorder,
    backgroundColor: light.tabBar,
    opacity: 0,
    transformOrigin: 'bottom right',
  },
  rows: {
    opacity: 0,
    transformOrigin: 'bottom right',
  },
  rowContent: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    gap: spacing.xxs,
  },
  row: {
    minHeight: dp(60),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    paddingLeft: spacing.xs,
    paddingRight: spacing.xl,
    borderRadius: radii.lg,
  },
  rowPressed: { backgroundColor: light.tabPressedFill },
  // Centred on the row: FitText's box stretches by default, which would pin the line to the row's top.
  rowLabelBox: { flex: 1, minWidth: 0, alignSelf: 'center' },
  // Lifted by the 3D objects' optical offset (their side and shadow add weight below), so the object and
  // its word share one centre line.
  rowIcon: { transform: [{ translateY: -ICON * OBJECT3D_OPTICAL_LIFT }] },
  rowLabel: { ...typography.menuAction, color: light.text },
  action: { width: ACTION_SIZE, height: ACTION_SIZE + ACTION_LIP },
  actionLip: {
    position: 'absolute',
    top: ACTION_LIP,
    width: ACTION_SIZE,
    height: ACTION_SIZE,
    borderRadius: ACTION_SIZE / 2,
    backgroundColor: light.solidLip,
  },
  actionFace: {
    width: ACTION_SIZE,
    height: ACTION_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: ACTION_SIZE / 2,
    backgroundColor: light.solid,
  },
  plus: { width: PLUS_LENGTH, height: PLUS_LENGTH, alignItems: 'center', justifyContent: 'center' },
  plusBar: {
    position: 'absolute',
    width: PLUS_LENGTH,
    height: PLUS_BAR,
    borderRadius: PLUS_BAR / 2,
    backgroundColor: light.textOnSolid,
  },
  plusBarVertical: { transform: [{ rotate: '90deg' }] },
});
