import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  LayoutAnimationConfig,
  Easing,
  LinearTransition,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useDragDismiss } from '@/components/motion/useDragDismiss';
import { colors, layout, light, motion, radii, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

/**
 * Card geometry, concentric at every level: a nested corner's radius is its parent's radius less the
 * gap between them, so both curves share one centre and the band between them stays even.
 *
 * - The card floats 8 inside the screen edge, so its 40 is the phone's own corner less that margin.
 * - Its content sits 16 in, so the surfaces in it (fields, panels) take 40 − 16 = 24.
 * - A field's content sits 16 in again, so anything in a field's corner takes 24 − 16 = 8. Controls
 *   centred on an edge (chips, buttons) are pills: they meet no corner.
 */
const CARD_PADDING = spacing.md; // 16
export const ACTION_CARD_INNER_RADIUS = radii.lg; // 24
const CARD_RADIUS = ACTION_CARD_INNER_RADIUS + CARD_PADDING; // 40
const CARD_MARGIN = spacing.xs; // 8
const GRABBER_WIDTH = dp(36);
const GRABBER_HEIGHT = dp(5);

const { actionCard } = motion;
const { dismiss } = actionCard;
const FADE_IN = { duration: actionCard.fadeMs, easing: Easing.out(Easing.cubic) } as const;
const CLOSE = { duration: actionCard.closeMs, easing: Easing.in(Easing.cubic) } as const;
const REDUCED = { duration: 120 } as const;
const SCRIM_IN = { duration: motion.scrim.inMs, easing: Easing.out(Easing.quad) } as const;
const SCRIM_OUT = { duration: motion.scrim.outMs, easing: Easing.out(Easing.quad) } as const;
/** The card gliding to a new size, on the curve its contents' own layout transitions share. */
export const CARD_RESIZE = LinearTransition.duration(motion.cardResize.ms).easing(Easing.bezier(...motion.cardResize.curve));

/**
 * Registers a lock while a step must not be dismissed (signing, submitting). Returns the release.
 * `null` outside a card.
 */
const LockContext = createContext<(() => () => void) | null>(null);

type Layers = {
  /** 0 to 1 as a stacked card opens over this one; this card recedes by it. */
  readonly stack: SharedValue<number>;
  readonly setLayer: (layer: ReactNode) => void;
};
const LayerContext = createContext<Layers | null>(null);

/**
 * Shows `layer` above the card (a picker that opens over it), rendered by the card so it covers the
 * card and is not clipped by its scroll view. Pass the layer for as long as the caller is mounted,
 * with its own `visible` flag, so it can animate out; it is removed when the caller unmounts.
 * Outside a card it does nothing.
 */
export function useActionCardLayer(layer: ReactNode): void {
  const layers = useContext(LayerContext);
  useEffect(() => {
    layers?.setLayer(layer);
  }, [layer, layers]);
  useEffect(() => () => layers?.setLayer(null), [layers]);
}

/** The value a stacked layer drives (0 to 1) to make the card recede; null outside a card. */
export function useActionCardStack(): SharedValue<number> | null {
  return useContext(LayerContext)?.stack ?? null;
}

/**
 * Keeps the card open while `locked`: a drag only gives a little and springs back, and the scrim and
 * the back button do nothing. Returns whether this is inside an `ActionCard`.
 */
export function useActionCardLock(locked: boolean): boolean {
  const lock = useContext(LockContext);
  useEffect(() => (locked && lock !== null ? lock() : undefined), [lock, locked]);
  return lock !== null;
}

/**
 * A floating card for a short task (receive, swap, send) over the current screen instead of a new
 * one. No title and no close button: its content says what it is, and it closes the way iOS sheets
 * do, by dragging it down or tapping outside it. Android's back button closes it too.
 *
 * Built so it does not close by accident:
 * - A drag only starts after 12 points of downward travel and fails on sideways movement, so taps,
 *   typing, and text selection in its fields never move it. While its body is scrolled, dragging
 *   scrolls; the card follows only from the top of its content, and never upward.
 * - It closes only past a third of its height or on a clear downward flick; anything less springs it
 *   back.
 * - With the keyboard up, the first tap outside only puts the keyboard away.
 * - Taps outside in the first moments after opening are ignored, so the tap that opened it, or one
 *   landing a frame late, cannot close it.
 * - While a step holds a lock (signing a transaction), it cannot be dismissed at all.
 * Screen readers get the scrim as a labelled close button and the escape gesture.
 *
 * Drawn in the app's own tree, not a native modal, so it moves on the frame after the tap: it rises on
 * a duration-based spring while it fades in, and leaves quicker on an ease-in curve. It keeps its own
 * safe-area edges and lifts above the keyboard with its own `KeyboardAvoidingView`.
 */
export function ActionCard({
  accessibilityLabel,
  children,
  onClose,
  visible,
}: {
  /** What the card is, for screen readers (there is no visible title). */
  readonly accessibilityLabel: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly visible: boolean;
}) {
  const reduceMotion = useReducedMotion();
  // Mounted while shown and through the exit. Set during render, so the card is in the same commit
  // as the request to show it, not one render later.
  const [present, setPresent] = useState(visible);
  if (visible && !present) setPresent(true);
  // Only while the card fades: drawn as one cached layer. Dropped once it has landed.
  const [settling, setSettling] = useState(false);
  const rise = useSharedValue(0);
  const fade = useSharedValue(0);
  const leaving = useSharedValue(0);
  const dim = useSharedValue(0);
  const locks = useSharedValue(0);
  const { drag, height, onLayout: measure, onScroll: scrollHandler, pan, scroll } = useDragDismiss({
    enabled: visible,
    locks,
    margin: CARD_MARGIN,
    onDismiss: onClose,
  });
  // A card stacked on this one (a picker): this one recedes a little behind it, as iOS stacks sheets.
  const stack = useSharedValue(0);
  const [layer, setLayer] = useState<ReactNode>(null);
  const layers = useMemo(() => ({ stack, setLayer }), [stack]);
  const openedAt = useRef(0);
  const keyboardUp = useRef(false);

  const lock = useCallback(() => {
    locks.set(locks.get() + 1);
    return () => locks.set(Math.max(0, locks.get() - 1));
  }, [locks]);

  const requestClose = useCallback(() => {
    if (locks.get() > 0) return;
    onClose();
  }, [locks, onClose]);

  useEffect(() => {
    if (visible) {
      openedAt.current = Date.now();
      leaving.set(0);
      drag.set(0);
      dim.set(withTiming(1, SCRIM_IN));
      setSettling(true);
      rise.set(reduceMotion ? 1 : withSpring(1, actionCard.open));
      fade.set(withTiming(1, reduceMotion ? REDUCED : FADE_IN, (done) => {
        if (done === true) runOnJS(setSettling)(false);
      }));
      return;
    }
    leaving.set(1);
    dim.set(withTiming(0, SCRIM_OUT));
    rise.set(withTiming(0, reduceMotion ? REDUCED : CLOSE));
    fade.set(withTiming(0, reduceMotion ? REDUCED : CLOSE, (done) => {
      if (done === true) runOnJS(setPresent)(false);
    }));
  }, [dim, drag, fade, leaving, reduceMotion, rise, visible]);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      keyboardUp.current = true;
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardUp.current = false;
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  useEffect(() => {
    if (!visible) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      requestClose();
      return true;
    });
    return () => subscription.remove();
  }, [requestClose, visible]);

  const tapOutside = () => {
    if (Date.now() - openedAt.current < dismiss.tapGuardMs) return;
    if (keyboardUp.current) {
      Keyboard.dismiss();
      return;
    }
    requestClose();
  };


  const scrimStyle = useAnimatedStyle(() => {
    // The scrim lightens as the card is dragged away, so the drag reads as the card leaving.
    const share = height.get() === 0 ? 0 : Math.min(Math.max(drag.get(), 0) / height.get(), 1);
    return { opacity: dim.get() * light.scrimOpacity * (1 - share * 0.6) };
  });
  const cardStyle = useAnimatedStyle(() => {
    if (reduceMotion) return { opacity: fade.get(), transform: [{ translateY: drag.get() }] };
    const p = rise.get();
    const travel = leaving.get() === 1 ? actionCard.closeTravel : actionCard.travel;
    const behind = stack.get();
    return {
      opacity: fade.get(),
      transform: [
        { translateY: (1 - p) * travel + drag.get() - behind * actionCard.stack.lift },
        { scale: (actionCard.fromScale + (1 - actionCard.fromScale) * p) * (1 - behind * actionCard.stack.shrink) },
      ],
    };
  });

  if (!present) return null;

  return (
    <View pointerEvents={visible ? 'box-none' : 'none'} style={StyleSheet.absoluteFill}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]} />
      <Pressable
        accessibilityLabel={`Close ${accessibilityLabel}`}
        accessibilityRole="button"
        onPress={tapOutside}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView edges={['top', 'bottom']} pointerEvents="box-none" style={styles.fill}>
        {/* The keyboard never covers the card, on either platform: the app draws edge to edge on
            Android, so the window does not resize there either, and padding works on both. */}
        <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={styles.anchor}>
          {/* Two layers, so the card can resize smoothly. The stage fills the space and carries the
              rise, fade and drag transforms; it never changes size, so the card inside it is the view
              whose frame moves when content comes or goes, and that frame glides (`CARD_RESIZE`) on
              the iOS sheet curve instead of jumping. Content that moves inside the card uses the
              same curve, so the card's top edge and its rows travel together. */}
          <Animated.View pointerEvents="box-none" style={[styles.stage, cardStyle]}>
          <GestureDetector gesture={pan}>
            <Animated.View
              accessibilityLabel={accessibilityLabel}
              accessibilityViewIsModal
              {...(reduceMotion ? {} : { layout: CARD_RESIZE })}
              onAccessibilityEscape={requestClose}
              onLayout={measure}
              renderToHardwareTextureAndroid={Platform.OS === 'android' && settling}
              shouldRasterizeIOS={Platform.OS === 'ios' && settling}
              style={styles.card}
            >
              <View
                accessibilityActions={[{ name: 'activate', label: 'Close' }]}
                accessibilityHint="Drag down or tap outside to close"
                accessibilityLabel="Close"
                accessibilityRole="button"
                accessible
                onAccessibilityAction={requestClose}
                style={styles.grabberArea}
              >
                <View style={styles.grabber} />
              </View>
              <GestureDetector gesture={scroll}>
                {/* The scroll view's own frame glides on the card's curve too. Without it, a card that
                    shrank cut its viewport to the new height on the first frame while the rows inside
                    were still gliding up from where they were, so the action at the foot vanished under
                    the viewport's edge for a moment (closing the swap card's details hid Swap). */}
                <Animated.ScrollView
                  {...(reduceMotion ? {} : { layout: CARD_RESIZE })}
                  bounces={false}
                  contentContainerStyle={styles.body}
                  keyboardShouldPersistTaps="handled"
                  onScroll={scrollHandler}
                  scrollEventThrottle={16}
                  showsVerticalScrollIndicator={false}
                  style={styles.scroll}
                >
                  <LockContext.Provider value={lock}>
                    {/* What is in the card when it opens rides in with the card; only rows that land
                        afterwards play their own entrance. Without this, every row faded and rose on
                        its own while the card was still rising, and the card looked like it jumped. */}
                    <LayoutAnimationConfig skipEntering>
                      <LayerContext.Provider value={layers}>{children}</LayerContext.Provider>
                    </LayoutAnimationConfig>
                  </LockContext.Provider>
                </Animated.ScrollView>
              </GestureDetector>
            </Animated.View>
          </GestureDetector>
          </Animated.View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      {layer}
    </View>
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
  // Fills the anchor and never changes size, bottom-anchoring the card inside it; touches outside the
  // card fall through to the scrim.
  stage: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  // Clipped to its corners, so while its frame glides to a new size the content laid out at the final
  // size never shows past the edge.
  card: {
    flexShrink: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    overflow: 'hidden',
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surface,
  },
  // The drag affordance (iOS sheet grabber): decorative, centred, with room above and below.
  grabberArea: {
    alignItems: 'center',
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
  },
  grabber: {
    width: GRABBER_WIDTH,
    height: GRABBER_HEIGHT,
    borderRadius: GRABBER_HEIGHT / 2,
    backgroundColor: light.grabber,
  },
  scroll: { flexGrow: 0 },
  body: {
    gap: spacing.md,
    paddingTop: spacing.xs,
    paddingHorizontal: CARD_PADDING,
    paddingBottom: CARD_PADDING,
  },
});
