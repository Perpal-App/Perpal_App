import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { LineIcon } from '@/assets/svg/line/LineIcon';
import { Loader } from '@/components/feedback/Loader';
import { RollingText } from '@/components/motion/RollingText';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { decimal, stakeReserve } from '@/integrations/perps-arena/funds';
import { showAppToast } from '@/storage/appToast';
import { dp, textCap } from '@/theme/density';
import { light, motion, spacing, typography } from '@/theme/tokens';
import type { ArenaAction } from '../hooks/useArenaLobby';
import { stakeReview } from '../stakeReview';

type Paired = Extract<ArenaSeat, { phase: 'paired' }>;

/**
 * Draws nothing on the card: the stake and prize are its tiles and the action is its button. A missing balance
 * is something to act on, so it is a toast, once per shortfall (the balances recheck by themselves).
 */
export function StakeApproval({ seat, now }: { readonly seat: Paired; readonly now: number }) {
  const shortfall = seat.funding ? stakeReview(seat, now).shortfall ?? null : null;
  const toasted = useRef<string | null>(null);
  useEffect(() => {
    if (shortfall === null) {
      toasted.current = null;
      return;
    }
    if (shortfall === toasted.current) return;
    toasted.current = shortfall;
    showAppToast({ outcome: 'info', message: shortfall });
  }, [shortfall]);
  return null;
}

/**
 * The stake action, the card's one primary button. Ready to sign: `Stake 1 USDC` with the quote's countdown
 * beside it (a line stopwatch and the seconds, rolling). Anything else (the quote preparing or refreshing after
 * it expired, balances being checked, the opponent funding, your signature waiting for theirs) is the same
 * button with a loader in place of the countdown, and the flow carries on by itself when the server moves; nothing else on the card
 * is held, so Leave stays available. The reserve and what each state means are read to screen readers.
 */
export function StakeButton({ seat, now, busy, onAction, unit }: {
  readonly seat: Paired;
  readonly now: number;
  readonly busy: boolean;
  readonly onAction: (action: ArenaAction) => void;
  readonly unit: string;
}) {
  if (!seat.funding) return null;
  const review = stakeReview(seat, now);
  const q = seat.funding.phase === 'review' ? seat.funding.quote : null;
  const reserve = q ? decimal(String(stakeReserve(q.index)), 9) : null;
  const label = `Stake ${seat.stake} ${unit}`;
  const ready = review.action === 'sign' && review.seconds !== null && !busy;
  // One button for every state, so nothing is swapped and nothing moves: the face and label hold still, and
  // only the slot after the label crosses between the countdown and a loader. While not ready the button is
  // locked without dimming (a dim would flash on every refresh).
  return (
    <ChunkyButton
      accessibilityHint={ready
        ? `Signs one joint transaction with test funds${reserve ? `, with up to ${reserve} SOL held for fees` : ''}. `
          + `The quote expires in ${review.seconds} seconds.`
        : review.note}
      interactionLocked={!ready}
      label={label}
      onPress={() => onAction({ action: 'ready', id: seat.id, revision: seat.revision })}
      size="compact"
      trailing={<Countdown ready={ready} seconds={review.seconds ?? 0} />}
    />
  );
}

/**
 * The slot after the label, one fixed size whatever it shows, so the label never shifts: wide enough for the
 * stopwatch and the widest count ("88s"). Ready, it shows the stopwatch and the seconds, which roll digit by
 * digit as they change (`RollingText`, the swap card's figures); otherwise a loader. The two cross-fade on
 * the UI thread (opacity only), each laid over the other, so the change is smooth and the layout still.
 */
function Countdown({ ready, seconds }: { readonly ready: boolean; readonly seconds: number }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.slot}>
      {/* The widest count, invisible: it sizes the slot, so a 9 and a 10 take the same room. */}
      <View style={styles.timer}>
        <View style={styles.icon} />
        <Text maxFontSizeMultiplier={textCap(1.15)} style={[styles.seconds, styles.hidden]}>88s</Text>
      </View>
      {ready ? (
        <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key="timer" style={[styles.layer, styles.timer]}>
          <LineIcon color={light.textOnSolid} name="timer" size={TIMER} />
          <View style={styles.count}>
            <RollingText anchor="right" style={styles.seconds} text={`${seconds}s`} />
          </View>
        </Animated.View>
      ) : (
        <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key="loader" style={[styles.layer, styles.loader]}>
          <Loader color={light.textOnSolid} />
        </Animated.View>
      )}
    </View>
  );
}

const TIMER = dp(16);
const SLOT_IN = FadeIn.duration(motion.valueFadeMs);
const SLOT_OUT = FadeOut.duration(motion.arena.avatarOutMs);
const styles = StyleSheet.create({
  slot: { flexShrink: 0 },
  layer: { ...StyleSheet.absoluteFill },
  // A quiet group after the label, white on the violet face (5.30:1), seconds tabular so the count holds still.
  timer: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  icon: { width: TIMER, height: TIMER },
  count: { flex: 1, alignItems: 'flex-end' },
  seconds: { ...typography.buttonCompact, color: light.textOnSolid, fontVariant: ['tabular-nums'] },
  hidden: { opacity: 0 },
  loader: { alignItems: 'center', justifyContent: 'center' },
});
