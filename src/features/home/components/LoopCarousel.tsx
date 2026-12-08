import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { colors, layout, light, motion, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

const GAP = spacing.xs;
/** How far a card beside the current one shrinks, so the one in front reads as chosen (iOS-style). */
const SIDE_SCALE = 0.94;
/** The autoplay's glide: UIKit's ease-in-out, on the UI thread at the display's rate. */
const GLIDE = { duration: motion.banner.glideMs, easing: Easing.bezier(0.42, 0, 0.58, 1) } as const;
const DOT = dp(8);
const DOT_ACTIVE = dp(20);

/**
 * Home's looping carousel, shared by the lesson banners and the news: one card per page, the front one
 * filling the content column, its neighbours a little smaller in the gutters on both sides, each edge
 * fading into the page, and page dots under it.
 *
 * It turns in a loop: after the last card comes the first again, in the same direction, never a rewind.
 * The row has wraparound cards on either side. When it settles on one, it jumps to the matching card
 * in the main set. Each wrapped page has its matching neighbour in the gutter during the jump.
 *
 * Swipe to move a page at a time, or let it move on by itself every `motion.banner.autoplayMs` while
 * Home is in front. The glide is driven on the UI thread (`glideMs`, ease-in-out), the same pace on both
 * platforms. Touching it stops the glide at once; autoplay carries on `resumeMs` after the last touch.
 * `renderItem` gets a `hold` to call from a card's press, so opening one also holds the autoplay. No
 * autoplay under reduce motion. The dots' pill and the side cards' scale follow the scroll on the UI
 * thread. Cards are stretched to the tallest one's height, so the row is one size.
 */
export function LoopCarousel<T>({ accessibilityLabel, autoplayOffsetMs = 0, dots = true, gutter, items, keyOf, renderItem, windowImages = false }: {
  readonly accessibilityLabel: string;
  /** Shifts this carousel's beat against another on the same screen, so they never turn together. */
  readonly autoplayOffsetMs?: number;
  /** Page dots under the row; off where the cards say enough on their own (the news). */
  readonly dots?: boolean;
  readonly gutter: number;
  readonly items: readonly T[];
  readonly keyOf: (item: T) => string;
  readonly renderItem: (item: T, hold: () => void, loadImage: boolean) => ReactNode;
  /** Mount photos around the current page while keeping every card's layout in the row. */
  readonly windowImages?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const window = useWindowDimensions();
  const [width, setWidth] = useState(() => Math.round(Math.min(window.width, layout.maxContentWidth)));
  const card = Math.max(0, width - gutter * 2);
  const page = card + GAP;
  const count = items.length;
  const looping = count > 1;
  const home = looping ? Math.min(2, count) : 0;
  const before = looping ? items.slice(-home) : [];
  const after = looping ? items.slice(0, home) : [];
  const scroll = useAnimatedRef<Animated.ScrollView>();
  const offset = useSharedValue(home * page);
  const initialOffset = useRef({ x: home * page, y: 0 }).current;
  const [imagePage, setImagePage] = useState(home);
  // Only cross to JavaScript at page boundaries. The glide and scales still run frame by frame natively.
  useAnimatedReaction(
    () => windowImages && page > 0 ? Math.round(offset.get() / page) : home,
    (next, previous) => {
      if (windowImages && next !== previous) runOnJS(setImagePage)(next);
    },
  );
  // Preload the destination of an invisible wrap jump before the scroll settles there.
  const centredImagePage = looping ? home + wrapIndex(imagePage - home, count) : home;
  const geometry = useRef({ count, home, page });
  // The page the row is on, including the wraparound cards.
  const index = useRef(home);
  const heldUntil = useRef(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    offset.set(event.contentOffset.x);
  });
  // The autoplay's position, glided on the UI thread; while `gliding`, each frame scrolls the row to it.
  const glide = useSharedValue(0);
  const gliding = useSharedValue(false);
  useAnimatedReaction(() => glide.get(), (x) => {
    if (gliding.get()) scrollTo(scroll, x, 0, false);
  });
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next > 0 && next !== width) setWidth(next);
  };
  const hold = useCallback(() => {
    heldUntil.current = Date.now() + motion.banner.resumeMs;
    if (gliding.get()) {
      gliding.set(false);
      cancelAnimation(glide);
    }
  }, [glide, gliding]);
  // Back to the same card in the middle copy, instantly, so the loop can go on either way.
  const recentre = useCallback(() => {
    if (!looping) return;
    const wrapped = home + wrapIndex(index.current - home, count);
    if (wrapped === index.current) return;
    index.current = wrapped;
    scroll.current?.scrollTo({ x: wrapped * page, animated: false });
  }, [count, home, looping, page, scroll]);
  // The native initial offset already positions the first page. Reposition only if its geometry changes.
  useEffect(() => {
    const previous = geometry.current;
    if (previous.count === count && previous.home === home && previous.page === page) return;
    const current = previous.count === 0 ? 0 : wrapIndex(index.current - previous.home, previous.count);
    geometry.current = { count, home, page };
    index.current = home + Math.min(current, Math.max(0, count - 1));
    if (windowImages) setImagePage(index.current);
    scroll.current?.scrollTo({ x: index.current * page, animated: false });
  }, [count, home, page, scroll, windowImages]);
  // Autoplay only while Home is the screen in front.
  useFocusEffect(useCallback(() => {
    if (reduceMotion || !looping) return undefined;
    const tick = () => {
      if (Date.now() < heldUntil.current) return;
      // Settle into the middle copy first (unseen), then move on one: always forwards.
      recentre();
      const from = index.current * page;
      index.current += 1;
      glide.set(from);
      gliding.set(true);
      glide.set(withTiming(index.current * page, GLIDE, () => { gliding.set(false); }));
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = setTimeout(() => { timer = setInterval(tick, motion.banner.autoplayMs); }, autoplayOffsetMs);
    return () => {
      clearTimeout(start);
      if (timer !== undefined) clearInterval(timer);
      gliding.set(false);
      cancelAnimation(glide);
    };
  }, [autoplayOffsetMs, glide, gliding, looping, page, recentre, reduceMotion]));

  if (count === 0) return null;
  return (
    <View onLayout={onLayout} style={styles.root}>
      <View>
        <Animated.ScrollView
          ref={scroll}
          accessibilityLabel={accessibilityLabel}
          contentContainerStyle={[styles.row, { paddingHorizontal: gutter }]}
          contentOffset={initialOffset}
          decelerationRate="fast"
          disableIntervalMomentum
          horizontal
          onMomentumScrollEnd={(event) => {
            index.current = Math.round(event.nativeEvent.contentOffset.x / page);
            recentre();
          }}
          onScroll={onScroll}
          onScrollBeginDrag={hold}
          onTouchStart={hold}
          removeClippedSubviews={Platform.OS === 'android'}
          scrollEnabled={looping}
          scrollEventThrottle={16}
          showsHorizontalScrollIndicator={false}
          snapToInterval={page}
        >
          {[before, items, after].flatMap((group, groupIndex) => {
            const start = groupIndex === 0 ? 0 : groupIndex === 1 ? home : home + count;
            return group.map((item, at) => {
              const position = start + at;
              const loadImage = !windowImages
                || Math.abs(position - imagePage) <= 1
                || Math.abs(position - centredImagePage) <= 1;
              return (
                <Slot
                  hidden={groupIndex !== 1}
                  key={`${groupIndex}:${keyOf(item)}`}
                  last={position === count + 2 * home - 1}
                  offset={offset}
                  page={page}
                  position={position}
                  width={card}
                >
                  {renderItem(item, hold, loadImage)}
                </Slot>
              );
            });
          })}
        </Animated.ScrollView>
        {/* The gutters fade into the page on both sides, over the neighbours, never over the front card. */}
        <LinearGradient
          colors={[colors.background, light.pageClear]}
          end={{ x: 1, y: 0 }}
          pointerEvents="none"
          start={{ x: 0, y: 0 }}
          style={[styles.fade, styles.fadeLeft, { width: gutter }]}
        />
        <LinearGradient
          colors={[light.pageClear, colors.background]}
          end={{ x: 1, y: 0 }}
          pointerEvents="none"
          start={{ x: 0, y: 0 }}
          style={[styles.fade, styles.fadeRight, { width: gutter }]}
        />
      </View>
      {looping && dots ? <PageDots count={count} offset={offset} page={page} /> : null}
    </View>
  );
}

function wrapIndex(index: number, count: number): number {
  return ((index % count) + count) % count;
}

/** A card's place in the row: its width, the gap after it, and its scale by how far it is from front. */
function Slot({ children, hidden, last, offset, page, position, width }: {
  readonly children: ReactNode;
  readonly hidden: boolean;
  readonly last: boolean;
  readonly offset: SharedValue<number>;
  readonly page: number;
  readonly position: number;
  readonly width: number;
}) {
  const style = useAnimatedStyle(() => {
    const away = page === 0 ? 0 : Math.min(Math.abs(position * page - offset.get()) / page, 1);
    return { transform: [{ scale: 1 - (1 - SIDE_SCALE) * away }] };
  });
  return (
    <Animated.View
      {...(hidden ? { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const } : {})}
      style={[styles.slot, { width, marginRight: last ? 0 : GAP }, style]}
    >
      {children}
    </Animated.View>
  );
}

/** Resting dots with one pill over the current page, slid by the scroll itself (transform only). */
function PageDots({ count, offset, page }: {
  readonly count: number;
  readonly offset: SharedValue<number>;
  readonly page: number;
}) {
  const step = DOT + spacing.xs;
  // The card in view, 0 to `count`, whichever copy the row is in. Between the last and the first the pill
  // slides back from the last dot to the first as the first card comes in, rather than jumping.
  const pill = useAnimatedStyle(() => {
    if (page === 0) return { transform: [{ translateX: 0 }] };
    const at = ((offset.get() / page) % count + count) % count;
    const last = count - 1;
    const x = at <= last ? at : last * (1 - (at - last));
    return { transform: [{ translateX: x * step }] };
  });
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.dots}>
      <View style={styles.dotRow}>
        {Array.from({ length: count }, (_, at) => <View key={at} style={styles.dot} />)}
        <Animated.View style={[styles.pill, pill]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // 12 between the cards and their dots.
  root: { gap: spacing.sm },
  fade: { position: 'absolute', top: 0, bottom: 0 },
  fadeLeft: { left: 0 },
  fadeRight: { right: 0 },
  row: { alignItems: 'stretch' },
  slot: { alignSelf: 'stretch' },
  // Only the dots' own height: they are not a control, so they take no touch-target room.
  dots: { alignItems: 'center', justifyContent: 'center', height: DOT },
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: light.bannerDot },
  // The current page: a violet pill over its dot, centred on it, moving with the scroll.
  pill: {
    position: 'absolute',
    left: (DOT - DOT_ACTIVE) / 2,
    width: DOT_ACTIVE,
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: light.bannerDotActive,
  },
});
