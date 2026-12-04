import * as Haptics from 'expo-haptics';
import {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useState,
  type ReactNode,
} from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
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
import {
  ReceiveArrowIcon,
  SwapIcon,
  WithdrawArrowIcon,
} from '@/assets/svg/FundingActionIcons';
import { ACTION_LIP, ACTION_SIZE } from '@/navigation/tabs/tabBarGeometry';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

const { tabBar } = motion;
const OPEN = { duration: tabBar.menuOpenMs, easing: Easing.bezier(0.22, 1, 0.36, 1) } as const;
const CLOSE = { duration: tabBar.menuCloseMs, easing: Easing.bezier(0.4, 0, 1, 1) } as const;
const REDUCED = { duration: 120 } as const;
const PRESS_IN = { duration: 70 } as const;
const TILE = 48;
const GLYPH = 24;
const PLUS_BAR = 4;
const PLUS_LENGTH = 24;

export type QuickAction = 'receive' | 'swap' | 'withdraw';
export type QuickActionsHandle = { close: () => void };

const ACTIONS: readonly { id: QuickAction; label: string; tile: string; icon: ReactNode }[] = [
  { id: 'receive', label: 'Receive', tile: light.tileDeposit, icon: <ReceiveArrowIcon color={light.textOnSolid} size={GLYPH} /> },
  { id: 'swap', label: 'Swap', tile: light.tileSwap, icon: <SwapIcon color={light.textOnSolid} size={GLYPH} /> },
  { id: 'withdraw', label: 'Withdraw', tile: light.tileWithdraw, icon: <WithdrawArrowIcon color={light.textOnSolid} size={GLYPH} /> },
];

/**
 * The quick-action button and its menu, as one self-contained layer over the tab bar.
 *
 * Built for a steady 60 fps:
 * - One shared value drives every moving part (scrim, card, rows, plus), so nothing can fall out of
 *   step. The animation is started inside the press handler, on the same frame as the tap, before
 *   React re-renders anything.
 * - Everything is always mounted. Opening never mounts or lays out views mid-animation; the only
 *   React state is `open`, which flips touch handling and accessibility, and it lives here, so
 *   opening the menu never re-renders the tab bar or its tabs.
 * - Only transform and opacity animate, and only on three views: the scrim, the card, and the plus.
 *   The card is rasterised once into a texture (`renderToHardwareTextureAndroid`,
 *   `shouldRasterizeIOS`), so each frame only scales and fades a bitmap. Its rows do not animate on
 *   their own: any animated child would invalidate that texture and force the card, its text, and
 *   its icons to redraw and re-composite on every frame, which is what made it feel heavy.
 * - An ease-out timing curve rather than a spring: it reaches full size quickly and settles without
 *   an overshoot, so the card never wobbles past its edge.
 */
export const QuickActions = memo(
  forwardRef<QuickActionsHandle, {
    readonly bottom: number;
    readonly right: number;
    readonly onAction: (action: QuickAction) => void;
  }>(function QuickActions({ bottom, right, onAction }, ref) {
    const reduceMotion = useReducedMotion();
    const [open, setOpen] = useState(false);
    const progress = useSharedValue(0);
    const pressed = useSharedValue(0);

    const animateTo = useCallback(
      (next: boolean) => {
        if (reduceMotion) progress.set(withTiming(next ? 1 : 0, REDUCED));
        else progress.set(withTiming(next ? 1 : 0, next ? OPEN : CLOSE));
        setOpen(next);
      },
      [progress, reduceMotion],
    );
    const close = useCallback(() => {
      if (progress.get() > 0 || open) animateTo(false);
    }, [animateTo, open, progress]);
    useImperativeHandle(ref, () => ({ close }), [close]);

    const toggle = useCallback(() => {
      animateTo(!open);
      if (Platform.OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }, [animateTo, open]);
    const choose = useCallback(
      (action: QuickAction) => {
        animateTo(false);
        onAction(action);
      },
      [animateTo, onAction],
    );

    const scrimStyle = useAnimatedStyle(() => ({ opacity: Math.min(progress.get(), 1) * 0.35 }));
    const cardStyle = useAnimatedStyle(() => {
      const p = progress.get();
      if (reduceMotion) return { opacity: p };
      return {
        opacity: interpolate(p, [0, 0.3], [0, 1], Extrapolation.CLAMP),
        transform: [{ scale: tabBar.menuFrom + (1 - tabBar.menuFrom) * p }],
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
          <Animated.View
            accessibilityElementsHidden={!open}
            accessibilityViewIsModal={open}
            importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
            pointerEvents={open ? 'auto' : 'none'}
            renderToHardwareTextureAndroid
            shouldRasterizeIOS
            style={[styles.card, cardStyle]}
          >
            {ACTIONS.map((action) => (
              <ActionRow
                key={action.id}
                action={action.id}
                label={action.label}
                onChoose={choose}
                tile={action.tile}
              >
                {action.icon}
              </ActionRow>
            ))}
          </Animated.View>
          <Pressable
            accessibilityLabel={open ? 'Close quick actions' : 'Quick actions'}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={toggle}
            onPressIn={() => pressed.set(withTiming(1, PRESS_IN))}
            onPressOut={() => pressed.set(withSpring(0, tabBar.press))}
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
  children,
  label,
  onChoose,
  tile,
}: {
  readonly action: QuickAction;
  readonly children: ReactNode;
  readonly label: string;
  readonly onChoose: (action: QuickAction) => void;
  readonly tile: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => onChoose(action)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.tile, { backgroundColor: tile }]}
      >
        {children}
      </View>
      <Text style={styles.rowLabel}>{label}</Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  scrim: { backgroundColor: light.scrim },
  anchor: { position: 'absolute', alignItems: 'flex-end' },
  // No shadow: it would be re-rendered on every frame of the scale. A hairline border and the scrim
  // behind it separate the card instead.
  card: {
    position: 'absolute',
    right: 0,
    bottom: ACTION_SIZE + ACTION_LIP + spacing.sm,
    minWidth: 220,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    gap: spacing.xxs,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: light.tabBarBorder,
    backgroundColor: light.tabBar,
    opacity: 0,
    transformOrigin: 'bottom right',
  },
  row: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    paddingLeft: spacing.xs,
    paddingRight: spacing.xl,
    borderRadius: radii.lg,
  },
  rowPressed: { backgroundColor: light.tabActiveFill },
  tile: {
    width: TILE,
    height: TILE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    borderCurve: 'continuous',
  },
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
