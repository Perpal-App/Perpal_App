import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { countdownText, eventTimeText, type PastEvent } from '@/features/home/components/eventsMath';
import type { MajorFinanceEvent } from '@/integrations/market-data/marketBriefing';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';

const NODE = 24;
const RAIL = 2;

/**
 * The releases as a timeline you move along. Two runs on one rail:
 *
 * - Coming up, soonest first: white nodes on a grey rail, each counted down on a violet key (`In 2d 4h`).
 *   The next one is the level you are on: its node is ringed in the brand violet with a ring that breathes
 *   out, and it is marked `Up next`.
 * - Past 30 days, newest first: done nodes in the violet on a violet rail, each carrying its number from
 *   the chart's badges, and what Bitcoin did across it (`BTC ▲ +1.24% 24h`), in green or red.
 *
 * Countdowns tick once a minute from one timer for the whole list. The first rows rise in once as the tab
 * opens; nothing else animates but the next node's ring. Rows are memoised, so a minute's tick redraws
 * only the countdown keys.
 */
export function EventsTimeline({ ahead, past }: {
  readonly ahead: readonly MajorFinanceEvent[];
  readonly past: readonly PastEvent[];
}) {
  const now = useMinute();
  return (
    <View style={styles.root}>
      {ahead.length === 0 ? null : (
        <View style={styles.run}>
          <Text accessibilityRole="header" style={styles.heading}>Coming up</Text>
          {ahead.slice(0, 8).map((event, index) => (
            <Row
              countdown={countdownText(event.scheduledAtMs, now)}
              event={event}
              first={index === 0}
              index={index}
              key={`${event.scheduledAtMs}:${event.event}`}
              last={index === Math.min(ahead.length, 8) - 1}
              next={index === 0}
            />
          ))}
        </View>
      )}
      {past.length === 0 ? null : (
        <View style={styles.run}>
          <Text accessibilityRole="header" style={styles.heading}>Past 30 days</Text>
          {past.map((event, index) => (
            <Row
              done={event}
              event={event}
              first={index === 0}
              index={ahead.length + index}
              key={`${event.scheduledAtMs}:${event.event}`}
              last={index === past.length - 1}
            />
          ))}
        </View>
      )}
    </View>
  );
}

/** The time, to the minute, for every countdown in the list from one timer. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return Math.floor(now / 60_000) * 60_000;
}

const Row = memo(function Row({ countdown, done, event, first, index, last, next = false }: {
  readonly countdown?: string;
  readonly done?: PastEvent;
  readonly event: MajorFinanceEvent;
  readonly first: boolean;
  readonly index: number;
  readonly last: boolean;
  readonly next?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const move = done?.move ?? null;
  const spoken = [
    event.event,
    eventTimeText(event.scheduledAtMs),
    countdown,
    done === undefined ? undefined : `release ${done.number}`,
    move === null ? undefined : `Bitcoin ${move.bps < 0 ? 'down' : 'up'} ${move.text.replace(/[+\u2212]/u, '')} ${move.span === '24h' ? 'over the next day' : 'since'}`,
  ].filter(Boolean).join(', ');
  const staggered = !reduceMotion && index < motion.timeline.staggerRows;
  return (
    <Animated.View
      {...(staggered ? {
        entering: FadeInDown.duration(motion.timeline.rowInMs)
          .delay(index * motion.timeline.rowStaggerMs)
          .easing(Easing.out(Easing.cubic)),
      } : {})}
      accessibilityLabel={spoken}
      accessible
      style={styles.row}
    >
      {/* The rail: the line in from the row above (none on the first), this row's node, and the line on
          through the gap to the next row (none after the last). */}
      <View style={styles.rail}>
        <View style={[styles.lead, first ? styles.clear : done !== undefined ? styles.lineDone : styles.lineAhead]} />
        {next ? <Pulse /> : null}
        <View style={[styles.node, done !== undefined ? styles.nodeDone : next ? styles.nodeNext : styles.nodeAhead]}>
          {done === undefined ? (next ? <View style={styles.nextCore} /> : null) : (
            <Text style={styles.nodeNumber}>{done.number}</Text>
          )}
        </View>
        {last ? null : <View style={[styles.line, done !== undefined ? styles.lineDone : styles.lineAhead]} />}
      </View>
      <View style={styles.side}>
      <View style={styles.card}>
        <View style={styles.cardTop}>
          <Text style={styles.time}>{eventTimeText(event.scheduledAtMs)}</Text>
          {next ? <Text style={styles.upNext}>Up next</Text> : null}
        </View>
        <Text style={styles.name}>{event.event}</Text>
        {countdown === undefined ? null : (
          <View style={styles.countdown}>
            <Ionicons color={light.filterKey.violet.ink} name="time-outline" size={13} />
            <Text style={styles.countdownText}>{countdown}</Text>
          </View>
        )}
        {move === null ? null : (
          <View style={styles.move}>
            <Text style={styles.moveTicker}>BTC</Text>
            <Text style={[styles.moveValue, move.bps < 0 ? styles.down : styles.up]}>{`${move.bps < 0 ? '▼' : '▲'} ${move.text}`}</Text>
            <Text style={styles.moveSpan}>{move.span === '24h' ? '24h' : 'since'}</Text>
          </View>
        )}
      </View>
      </View>
    </Animated.View>
  );
});

/** The next release's ring, breathing out and fading, then resting: scale and opacity on the UI thread. */
function Pulse() {
  const reduceMotion = useReducedMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return undefined;
    p.set(withRepeat(withSequence(
      withTiming(0, { duration: 0 }),
      withTiming(1, { duration: motion.timeline.pulseMs, easing: Easing.out(Easing.quad) }),
      withDelay(motion.timeline.pulseRestMs, withTiming(1, { duration: 0 })),
    ), -1));
    return () => cancelAnimation(p);
  }, [p, reduceMotion]);
  const style = useAnimatedStyle(() => ({ opacity: 0.4 * (1 - p.get()), transform: [{ scale: 1 + p.get() * 0.9 }] }));
  if (reduceMotion) return null;
  return <Animated.View pointerEvents="none" style={[styles.pulse, style]} />;
}

const styles = StyleSheet.create({
  root: { gap: spacing.lg },
  // No gap: each row carries the 8 below it, so the rail runs unbroken through it.
  run: {},
  // Poppins SemiBold 15, 16.9:1 on the page.
  heading: { ...typography.moodLabel, marginBottom: spacing.xxs, color: colors.textPrimary },
  row: { flexDirection: 'row', gap: spacing.sm },
  // The card and the 8 under it, so the row (and the rail beside it) runs through the gap to the next.
  side: { flex: 1, minWidth: 0, paddingBottom: spacing.xs },
  // The rail column: a lead-in to the node at the card's first line, the line running on under it.
  rail: { width: NODE, alignItems: 'center' },
  lead: { width: RAIL, height: spacing.sm, borderRadius: RAIL / 2 },
  clear: { backgroundColor: 'transparent' },
  node: { width: NODE, height: NODE, alignItems: 'center', justifyContent: 'center', borderRadius: NODE / 2 },
  nodeDone: { backgroundColor: light.timeline.done },
  nodeAhead: { borderWidth: 2, borderColor: light.timeline.ring, backgroundColor: light.timeline.nodeAhead },
  nodeNext: { borderWidth: 3, borderColor: light.timeline.done, backgroundColor: light.timeline.nodeAhead },
  nextCore: { width: 8, height: 8, borderRadius: 4, backgroundColor: light.timeline.done },
  // White on the violet node, 5.3:1.
  nodeNumber: { ...typography.timelineBadge, color: light.timeline.onDone },
  pulse: {
    position: 'absolute',
    top: spacing.sm,
    width: NODE,
    height: NODE,
    borderRadius: NODE / 2,
    backgroundColor: light.timeline.done,
  },
  // The line on to the next row, through this row's 8 below the card.
  line: { flex: 1, width: RAIL, borderRadius: RAIL / 2 },
  lineAhead: { backgroundColor: light.timeline.ahead },
  lineDone: { backgroundColor: light.timeline.done },
  // Flat white on the page, the 20 corner, 12 inside.
  card: {
    gap: spacing.xxs,
    padding: spacing.sm,
    borderRadius: radii.lg - spacing.xxs,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  // 12 in the secondary ink, 7.9:1; `Up next` in the brand violet's ink, 6.6:1.
  time: { ...typography.newsMeta, flexShrink: 1, color: colors.textSecondary },
  upNext: { ...typography.timelineBadge, color: light.link },
  name: { ...typography.timelineTitle, color: colors.textPrimary },
  // The countdown on a violet key (ink 6.4:1 on its fill).
  countdown: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    marginTop: spacing.xxs,
    paddingHorizontal: spacing.xs,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: light.filterKey.violet.fill,
  },
  countdownText: { ...typography.tileChip, color: light.filterKey.violet.ink },
  // What the market did, on the news keys' grey: the move in green or red (6.3:1, 6.8:1).
  move: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs + 2,
    marginTop: spacing.xxs,
    paddingHorizontal: spacing.xs,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: light.newsChip,
  },
  moveTicker: { ...typography.tileChip, color: colors.textPrimary },
  moveValue: typography.tileChip,
  moveSpan: { ...typography.tileChip, color: colors.textSecondary },
  up: { color: light.tileGain },
  down: { color: light.tileLoss },
});
