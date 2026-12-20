import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { Loader } from '@/components/feedback/Loader';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { FitText } from '@/components/ui/FitText';
import { stakeUnits } from '@/integrations/perps-arena/funds';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { dp, textCap } from '@/theme/density';
import { light, motion, typography } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';
import { shortAmount, twoDecimals } from '../markSeries';
import { ButtonCountdown } from './ButtonCountdown';
import { StatKey, statTone, type StatTone } from './StatKey';

type Seat = Extract<ArenaSeat, { phase: 'game' }>;
type Props = {
  seat: Seat;
  now: number;
  busy: boolean;
  offline: boolean;
  onAction: (action: ArenaAction) => void;
};

const SLOT_IN = FadeIn.duration(motion.valueFadeMs);
const SLOT_OUT = FadeOut.duration(motion.arena.avatarOutMs);

/** Seconds left to vote on a rematch before the stake settles by itself. */
export function votingSeconds(seat: Seat, now: number): number {
  return seat.game.result ? Math.max(0, Math.ceil((seat.game.result.until - now) / 1_000)) : 0;
}

/**
 * What the round paid, as one soft stat key: the payout in the soft green with two coins, a refund (a draw or
 * a void round returns each stake) in the soft violet with one, nothing won in the soft red. The figure is the server's
 * payout once it has one, otherwise what the outcome is due. While the transfer settles a loader holds the key's
 * right end; once paid, the label turns past tense and the SOL the transactions cost (before rent rebates) takes
 * that place. The key's height and its figure never move.
 */
export function SettlementKey({ seat }: { seat: Seat }) {
  const { funding: f, stake, game: { result } } = seat;
  if (!f || !result) return null;
  const refund = result.outcome === 'void' || result.outcome === 'tie';
  const win = result.outcome === 'win';
  const due = stakeUnits(stake) * (refund ? 1n : win ? 2n : 0n);
  const paid = f.phase === 'paid';
  const value = `${twoDecimals(f.payout ?? String(due), 6, true)} USDC`;
  const tone: StatTone = refund ? 'refund' : win ? 'gain' : 'loss';
  const label = refund ? (paid ? 'Refunded' : 'Refund') : win ? (paid ? 'Paid out' : 'Payout') : 'Payout';
  const cost = paid && f.cost ? `${shortAmount(f.cost, 9)} SOL` : null;
  // While the rematch vote is open nothing is moving yet, so the key's end stays empty; the loader is the transfer.
  const settling = !paid && f.phase !== 'result';
  const ink = statTone(tone).label;
  return (
    <StatKey
      accessibilityLabel={`${label}, ${value}${cost ? `. Network cost before rent rebates, ${cost}` : settling ? '. Settling' : ''}`}
      icon={win ? 'coinPair' : 'coin'}
      label={label}
      tone={tone}
      value={value}
    >
      <View style={styles.end}>
        {cost ? (
          <Animated.View entering={SLOT_IN} key="cost" style={styles.cost}>
            <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={[styles.costLabel, { color: ink }]}>
              Network cost
            </Text>
            <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.costValue, { color: ink }]}>
              {cost}
            </FitText>
          </Animated.View>
        ) : !settling ? null : (
          <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key="loader" style={styles.loader}>
            <Loader accessibilityLabel="Settling" color={ink} />
          </Animated.View>
        )}
      </View>
    </StatKey>
  );
}

/**
 * The funded result's actions, compact. While the rematch vote is open: Rematch (Accept rematch when the
 * opponent asked first) with the seconds left rolling beside it, turning to a loader once you have asked, and
 * Settle now in grey (carrying the countdown itself when a void round cannot be replayed). Once paid: Review new
 * stake when both asked for a rematch (a loader once reviewed), then Back to lobby. Leaving the result
 * is local. The lobby keeps tracking the payment until the gateway can release the seat.
 */
export function SettlementActions({ seat, now, busy, offline, onAction }: Props) {
  const { funding: f, id, game: { result } } = seat;
  if (!f || !result) return null;
  const seconds = votingSeconds(seat, now);
  const voting = f.phase === 'result' && seconds > 0;
  const locked = offline || busy;
  const rematch = () => onAction({ action: 'rematch', id });
  if (voting) {
    const replayable = result.outcome !== 'void';
    return (
      <>
        {replayable && (
          <ChunkyButton
            accessibilityHint={result.requested ? 'Waiting for your opponent. This stake settles first.'
              : `Asks for another round at the same stake. Open for ${seconds} seconds.`}
            interactionLocked={locked || result.requested}
            label={result.invited && !result.requested ? 'Accept rematch' : 'Rematch'}
            onPress={rematch}
            size="compact"
            trailing={<ButtonCountdown ready={!result.requested} seconds={seconds} />}
          />
        )}
        <ChunkyButton
          accessibilityHint={replayable ? 'Settles the stake without a rematch.' : `Settles by itself in ${seconds} seconds.`}
          interactionLocked={locked}
          label="Settle now"
          onPress={() => onAction({ action: 'finish', id })}
          size="compact"
          trailing={replayable ? undefined : <ButtonCountdown ink={light.button.grey.label} ready seconds={seconds} />}
          variant="grey"
        />
      </>
    );
  }
  const paid = f.phase === 'paid';
  const again = paid && result.requested && result.invited;
  return (
    <>
      {again && (
        <ChunkyButton
          accessibilityHint={f.reviewed ? 'Waiting for your opponent to review the new stake.' : 'Opens the next round’s stake.'}
          interactionLocked={locked || f.reviewed}
          label="Review new stake"
          onPress={rematch}
          size="compact"
          trailing={f.reviewed ? <Loader color={light.textOnSolid} /> : undefined}
        />
      )}
      {!paid && (
        <Text accessibilityLiveRegion="polite" style={styles.progress}>
          {offline ? 'Reconnecting to check settlement…' : f.phase === 'refresh' ? 'Updating balance…'
            : result.outcome === 'tie' || result.outcome === 'void' ? 'Confirming refund…' : 'Confirming payout…'}
        </Text>
      )}
      <ChunkyButton
        accessibilityHint={paid ? 'Returns to matchmaking.' : 'Settlement continues in the lobby.'}
        interactionLocked={busy}
        label="Back to lobby"
        onPress={() => onAction({ action: 'dismiss', id })}
        size="compact"
        variant={again ? 'grey' : 'primary'}
      />
    </>
  );
}

const styles = StyleSheet.create({
  progress: { ...typography.bodyCompact, color: light.textSecondary, textAlign: 'center' },
  // The key's right end takes the same share as its figure, so the figure keeps its width in every state.
  end: { flex: 1, minWidth: 0, alignSelf: 'stretch', justifyContent: 'center' },
  cost: { gap: dp(2) },
  loader: { alignItems: 'flex-end' },
  costLabel: { ...typography.statLabel, textAlign: 'right' },
  costValue: { ...typography.statLabel, textAlign: 'right', fontVariant: ['tabular-nums'] },
});
