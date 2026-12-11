import { useCallback } from 'react';
import { Keyboard, type LayoutChangeEvent } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import {
  Easing,
  runOnJS,
  useAnimatedScrollHandler,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { motion } from '@/theme/tokens';

const { dismiss } = motion.actionCard;
const AWAY = { duration: motion.actionCard.closeMs, easing: Easing.in(Easing.cubic) } as const;

/**
 * Drag down to dismiss a floating card, tuned against accidental closes (`motion.actionCard.dismiss`):
 * - the drag starts after 12 points down and fails sideways, so taps, typing, and text selection
 *   inside never move the card;
 * - while the card's body is scrolled, dragging scrolls it; the card follows only from the top of
 *   its content, and never upward;
 * - it dismisses past a third of the card's height or on a deliberate flick, and springs back
 *   otherwise; while `locks` is above zero it only gives a little and springs back.
 *
 * Attach `pan` to the card, `scroll` to its scroll view (with `onScroll`), and `onLayout` to the card.
 * Read `drag` in the card's style. Everything runs on the UI thread; `onDismiss` is called on JS.
 */
export function useDragDismiss({
  enabled,
  locks,
  margin,
  onDismiss,
}: {
  readonly enabled: boolean;
  /** Steps that must not be dismissed (signing) hold this above zero. */
  readonly locks?: SharedValue<number>;
  /** The gap below the card, so a dismissed card travels fully off the edge. */
  readonly margin: number;
  readonly onDismiss: () => void;
}) {
  const drag = useSharedValue(0);
  const height = useSharedValue(0);
  const scrollY = useSharedValue(0);
  // A plain JS function for the worklet to call back into: a worklet can only capture values it can
  // copy to the UI thread, and the `Keyboard` module object is not one of them.
  const hideKeyboard = useCallback(() => Keyboard.dismiss(), []);

  const scroll = Gesture.Native();
  const pan = Gesture.Pan()
    .enabled(enabled)
    .activeOffsetY(dismiss.startDistance)
    .failOffsetX([-dismiss.startDistance, dismiss.startDistance])
    .simultaneousWithExternalGesture(scroll)
    .onStart(() => {
      if (scrollY.get() <= 0) runOnJS(hideKeyboard)();
    })
    .onUpdate((event) => {
      if (scrollY.get() > 0) return;
      const dy = Math.max(event.translationY, 0);
      drag.set((locks?.get() ?? 0) > 0 ? dy * dismiss.lockedResistance : dy);
    })
    .onEnd((event) => {
      const distance = drag.get();
      const far = distance > height.get() * dismiss.distanceShare;
      const flick = event.velocityY > dismiss.flickVelocity && distance > dismiss.flickMinDistance;
      if ((locks?.get() ?? 0) === 0 && (far || flick)) {
        drag.set(withTiming(height.get() + margin, AWAY));
        runOnJS(onDismiss)();
        return;
      }
      drag.set(withSpring(0, dismiss.settle));
    });

  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
  });
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    height.set(event.nativeEvent.layout.height);
  }, [height]);

  return { drag, height, onLayout, onScroll, pan, scroll };
}
