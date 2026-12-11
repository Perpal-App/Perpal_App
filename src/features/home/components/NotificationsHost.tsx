import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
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
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CARD_RESIZE } from '@/components/ui/ActionCard';
import { NotificationsSheet } from '@/features/home/components/NotificationsSheet';
import { usePriceAlerts } from '@/features/price-alerts/public';
import {
  countUnreadInAppNotifications,
  readVisibleNotifications,
  subscribeInAppNotifications,
} from '@/storage/inAppNotifications';
import {
  closeNotificationsPanel,
  readNotificationsPanel,
  subscribeNotificationsPanel,
} from '@/storage/notificationsPanel';
import { colors, layout, light, motion, radii, spacing } from '@/theme/tokens';

const { notifications } = motion;
const CLOSE = { duration: notifications.closeMs, easing: Easing.in(Easing.cubic) } as const;
/**
 * The contents leave first, on their own quick ease-out, while the shape has barely begun to shrink (at
 * 90 ms of the 220 ms ease-in it is still at about 93%). Driven off the shape's own progress they stayed
 * fully drawn until it was under half its size, and spilled past its edge for a moment.
 */
const CONTENT_OUT = { duration: notifications.contentOutMs, easing: Easing.out(Easing.quad) } as const;
/** An upward drag past this share of the panel, or a flick faster than this (pt/s), puts it away. */
const CLOSE_SHARE = 0.22;
const CLOSE_VELOCITY = -700;
const FROM_CONTENT_SCALE = 0.94;

/**
 * The notifications panel, drawn over the tab shell in the app's own tree (no native modal). It grows out of the bell the way the tab bar's + grows into
 * its menu: a solid grey shape morphs from the bell's disc to the panel (scale and corner, on one
 * spring), the contents fade in once the shape is mostly open, and closing runs it back into the bell,
 * quicker. Drag its foot up, tap outside, or press back to close. The panel's height follows its
 * contents on the card curve, so deleting rows or emptying it glides to the new size.
 *
 * The panel mounts on the first open and begins its morph when its bounds are available.
 */
export function NotificationsHost() {
  const open = useSyncExternalStore(subscribeNotificationsPanel, readPanelOpen, readPanelOpen);
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened ? <NotificationsMotion /> : null;
}

function readPanelOpen(): boolean {
  return readNotificationsPanel().open;
}

function NotificationsMotion() {
  const panel = useSyncExternalStore(subscribeNotificationsPanel, readNotificationsPanel, readNotificationsPanel);
  const { refresh } = usePriceAlerts();
  useEffect(() => { if (panel.open) void refresh(); }, [panel.open, refresh]);
  const activity = useSyncExternalStore(subscribeInAppNotifications, readVisibleNotifications, readVisibleNotifications);
  const reduceMotion = useReducedMotion();
  const [settling, setSettling] = useState(false);
  // Drawn only while open or on its way out. Closed, the morph shape rests on the bell at its size, and
  // a trace of it left drawn there read as a grey box behind the bell.
  const [shown, setShown] = useState(panel.open);
  if (panel.open && !shown) setShown(true);
  const hide = useCallback(() => {
    setSettling(false);
    if (!readNotificationsPanel().open) setShown(false);
  }, []);
  const progress = useSharedValue(0);
  // 1 while open; it goes to 0 the moment the panel starts closing, ahead of the shape.
  const contentGate = useSharedValue(0);
  const drag = useSharedValue(0);
  const dragStart = useSharedValue(0);
  const cardWidth = useSharedValue(1);
  const cardHeight = useSharedValue(1);
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);
  const fromWidth = useSharedValue<number>(layout.minTouchTarget);
  const fromHeight = useSharedValue<number>(layout.minTouchTarget);
  // Where the card sits in the window, from its own layout and its stage's (both arrive in the same
  // layout pass, the host being at the window's origin): no asynchronous measure before it can move.
  const stageAt = useRef<{ x: number; y: number } | null>(null);
  const cardAt = useRef<{ x: number; y: number; width: number } | null>(null);
  const openingOrigin = useRef<ReturnType<typeof readNotificationsPanel>['origin'] | undefined>(undefined);

  const start = useCallback(() => {
    const { open, origin } = readNotificationsPanel();
    const stage = stageAt.current;
    const box = cardAt.current;
    if (!open || stage === null || box === null) return;
    fromWidth.set(origin?.width ?? layout.minTouchTarget);
    fromHeight.set(origin?.height ?? layout.minTouchTarget);
    fromX.set(origin === null ? 0 : origin.x + origin.width - (stage.x + box.x + box.width));
    fromY.set(origin === null ? 0 : origin.y - (stage.y + box.y));
    if (openingOrigin.current === origin) return;
    openingOrigin.current = origin;
    drag.set(0);
    contentGate.set(1);
    if (reduceMotion) {
      progress.set(1);
      return;
    }
    // Cached as one layer only while it morphs, so scrolling and swiping later draw live.
    setSettling(true);
    progress.set(withSpring(1, notifications.open, (done) => {
      if (done === true) runOnJS(setSettling)(false);
    }));
  }, [contentGate, drag, fromHeight, fromWidth, fromX, fromY, progress, reduceMotion]);

  useEffect(() => {
    if (panel.open) {
      start();
      return;
    }
    openingOrigin.current = undefined;
    contentGate.set(reduceMotion ? 0 : withTiming(0, CONTENT_OUT));
    if (reduceMotion) {
      drag.set(0);
      progress.set(0);
      hide();
      return;
    }
    setSettling(true);
    drag.set(withTiming(0, CLOSE));
    progress.set(withTiming(0, CLOSE, (done) => {
      if (done === true) runOnJS(hide)();
    }));
    // `panel.origin` is a dependency so a reopen from a moved bell aims at where it is now.
  }, [contentGate, drag, hide, panel.open, panel.origin, progress, reduceMotion, start]);
  useEffect(() => {
    if (!panel.open) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeNotificationsPanel();
      return true;
    });
    return () => subscription.remove();
  }, [panel.open]);

  const onStageLayout = useCallback((event: LayoutChangeEvent) => {
    stageAt.current = { x: event.nativeEvent.layout.x, y: event.nativeEvent.layout.y };
    start();
  }, [start]);
  const onCardLayout = useCallback((event: LayoutChangeEvent) => {
    const { height, width, x, y } = event.nativeEvent.layout;
    cardWidth.set(Math.max(width, 1));
    cardHeight.set(Math.max(height, 1));
    cardAt.current = { x, y, width };
    start();
  }, [cardHeight, cardWidth, start]);

  const dragGesture = useMemo(() => Gesture.Pan()
    .activeOffsetY([-6, 6])
    .onStart(() => dragStart.set(drag.get()))
    .onUpdate((event) => {
      const next = dragStart.get() + event.translationY;
      drag.set(next > 0 ? next * 0.2 : next);
    })
    .onEnd((event) => {
      if (-drag.get() > cardHeight.get() * CLOSE_SHARE || event.velocityY < CLOSE_VELOCITY) {
        runOnJS(closeNotificationsPanel)();
        return;
      }
      drag.set(withSpring(0, notifications.open));
    }), [cardHeight, drag, dragStart]);

  // The morphing shape: the bell's disc at its place, growing to the card from the card's top right.
  const shapeStyle = useAnimatedStyle(() => {
    const p = progress.get();
    if (reduceMotion) return { opacity: p };
    const w = cardWidth.get();
    const h = cardHeight.get();
    const sx = fromWidth.get() / w;
    const sy = fromHeight.get() / h;
    return {
      // Fully clear at rest on the bell, never a faint square.
      opacity: p <= 0.001 ? 0 : interpolate(p, [0, 0.05], [0, 1], Extrapolation.CLAMP),
      borderRadius: interpolate(p, [0, 1], [Math.min(w, h) / 2, radii.panel]),
      transform: [
        { translateX: (1 - p) * fromX.get() },
        { translateY: (1 - p) * fromY.get() },
        { scaleX: sx + (1 - sx) * p },
        { scaleY: sy + (1 - sy) * p },
      ],
    };
  });
  // The contents: in once the shape is mostly open, out first and quicker when it closes (`contentGate`).
  const contentStyle = useAnimatedStyle(() => {
    const p = progress.get();
    const gate = contentGate.get();
    if (reduceMotion) return { opacity: Math.min(p, gate) };
    return {
      opacity: Math.min(interpolate(p, [0.45, 0.9], [0, 1], Extrapolation.CLAMP), gate),
      transform: [
        { translateX: (1 - p) * fromX.get() * 0.2 },
        { translateY: (1 - p) * fromY.get() * 0.2 },
        { scale: interpolate(p, [0.3, 1], [FROM_CONTENT_SCALE, 1], Extrapolation.CLAMP) },
      ],
    };
  });
  const dragStyle = useAnimatedStyle(() => ({ transform: [{ translateY: drag.get() }] }));
  const scrimStyle = useAnimatedStyle(() => {
    const share = 1 - Math.min(Math.max(-drag.get() / cardHeight.get(), 0), 1);
    return { opacity: Math.min(Math.max(progress.get(), 0), 1) * share * light.scrimOpacity };
  });

  const unread = countUnreadInAppNotifications(activity);
  return (
    <View
      accessibilityElementsHidden={!panel.open}
      importantForAccessibility={panel.open ? 'auto' : 'no-hide-descendants'}
      pointerEvents={panel.open ? 'box-none' : 'none'}
      style={StyleSheet.absoluteFill}
    >
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]} />
      <Pressable accessibilityLabel="Close notifications" accessibilityRole="button" onPress={closeNotificationsPanel} style={StyleSheet.absoluteFill} />
      <SafeAreaView edges={['top', 'bottom']} pointerEvents="box-none" style={styles.fill}>
        <Animated.View onLayout={onStageLayout} pointerEvents="box-none" style={[styles.stage, dragStyle]}>
          <Animated.View
            {...(reduceMotion ? {} : { layout: CARD_RESIZE })}
            onLayout={onCardLayout}
            style={[styles.card, !shown && styles.hidden]}
          >
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.shape, shapeStyle]} />
            <Animated.View
              renderToHardwareTextureAndroid={Platform.OS === 'android' && settling}
              shouldRasterizeIOS={Platform.OS === 'ios' && settling}
              style={[styles.content, contentStyle]}
            >
              <NotificationsSheet activity={activity} dragGesture={dragGesture} market={panel.market} unread={unread} />
            </Animated.View>
          </Animated.View>
        </Animated.View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { backgroundColor: light.scrim },
  stage: { flexShrink: 1, padding: spacing.xs, alignItems: 'flex-end' },
  // Sized to its contents from the top, up to the screen; clipped to its corners so rows gliding to a
  // new size never show past its edge.
  card: {
    flexShrink: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    overflow: 'hidden',
    borderRadius: radii.panel,
    borderCurve: 'continuous',
  },
  // The page grey as one solid card over the dimmed screen; white rows and chips sit on it.
  shape: { backgroundColor: colors.background, transformOrigin: 'top right' },
  // Closed: still laid out (so the next open measures at once), never drawn.
  hidden: { opacity: 0 },
  content: { flexShrink: 1, transformOrigin: 'top right' },
});
