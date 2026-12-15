import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ENTRY_LIMIT, LEVERAGE, moveWindow, ROUND_SECONDS, type Move } from '@/integrations/perps-arena/game';
import { arenaPot, type ArenaSeat } from '@/integrations/perps-arena/protocol';
import { colors, interfaceType, light, radii, spacing, typography } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';
import { dollars, MarkChart } from './MarkChart';
import { Settlement } from './Settlement';

type Props = {
  seat: Extract<ArenaSeat, { phase: 'game' }>;
  now: number;
  busy: boolean;
  offline: boolean;
  error: string | null;
  onAction: (action: ArenaAction) => void;
};

const outcomes = { win: 'You won', loss: 'Opponent won', tie: 'Draw', void: 'Round void' };
const moves = { long: 'Long', short: 'Short', close: 'Close', reverse: 'Reverse' };

function Score({ label, equity }: { label: string; equity: string }) {
  return (
    <View style={styles.score}>
      <Text style={styles.note}>{label}</Text>
      <Text style={styles.value}>{dollars(equity)}</Text>
    </View>
  );
}

function Result({ seat, now, busy, offline, onAction }: Props) {
  const { id, game, stake } = seat;
  const { result } = game;
  if (!result) return null;
  const seconds = Math.max(0, Math.ceil((result.until - now) / 1_000));
  const canReplay = result.reason !== 'feed' && seconds > 0;
  const message = result.reason === 'feed' ? 'The round could not be verified.'
    : result.reason === 'receipt' ? 'Final scores recovered from the devnet payout.'
    : result.reason === 'forfeit' ? (result.outcome === 'win' ? 'Your opponent forfeited.' : 'You forfeited.')
      : result.outcome === 'tie' ? 'Both players finished with the same equity.' : 'Final paper equity';
  return (
    <>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
        {outcomes[result.outcome]}
      </Text>
      <Text style={styles.note}>{message}</Text>
      {!seat.funding && seat.record !== 'paper' && (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {seat.record === 'confirmed' ? 'Match record confirmed on MagicBlock PER' : 'MagicBlock record pending'}
        </Text>
      )}
      {result.reason !== 'feed' && (
        <View style={styles.row}>
          <Score label="You" equity={game.equity} />
          <Score label="Opponent" equity={result.opponentEquity} />
        </View>
      )}
      {seat.funding ? <Settlement seat={seat} now={now} busy={busy} offline={offline} onAction={onAction} /> : (
      <>
      {canReplay && (
        <>
          <Text style={styles.note}>
            {result.requested ? 'Waiting for opponent' : result.invited ? 'Opponent wants a rematch' : 'Rematch available'}
            {' · '}{seconds}s
          </Text>
          {!result.requested && (
            <ChunkyButton
              label={`Rematch · ${stake} USDC`}
              accessibilityHint="Play again with the same paper stake if both players accept."
              disabled={busy || offline}
              onPress={() => onAction({ action: 'rematch', id })}
            />
          )}
        </>
      )}
      <ChunkyButton
        label={canReplay ? 'Finish' : 'Back to lobby'}
        disabled={busy || offline}
        variant={canReplay ? 'grey' : 'primary'}
        onPress={() => onAction({ action: 'finish', id })}
      />
      </>
      )}
    </>
  );
}

export function LiveMatch(props: Props) {
  const { seat, now, busy, offline, error, onAction } = props;
  const { game, stake, id } = seat;
  const { startsAt, prices, result, side, entry, entries, sequence, pending } = game;
  const [confirm, setConfirm] = useState(false);
  const tick = prices.length - 1;
  const countdown = startsAt === null ? null : Math.ceil((startsAt - now) / 1_000);
  const seconds = startsAt === null ? ROUND_SECONDS : Math.max(0, ROUND_SECONDS + Math.min(0, countdown ?? 0));
  const target = seat.funding ? moveWindow(startsAt, prices.length, now) : tick;
  const locked = busy || offline || tick < 0 || tick >= ROUND_SECONDS - 1 || !!pending ||
    game.equity === '0' || startsAt === null || target === null ||
    (!seat.funding && now >= startsAt + (tick + 1) * 1_000);
  const out = entries >= ENTRY_LIMIT;
  const move = (direction: Move) => {
    if (!locked && target !== null) onAction({ action: 'move', move: direction, id, sequence, tick: target });
  };
  const info = pending ? moves[pending] + ' queued for a live mark'
    : game.equity === '0' ? 'Zero equity · Trading stopped'
      : tick >= ROUND_SECONDS - 1 ? 'Closing on the final mark'
        : side && entry ? moves[side] + ' from ' + dollars(entry) : 'Flat';
  return (
    <View style={styles.card}>
      {offline && <Text accessibilityRole="alert" style={styles.error}>Reconnecting · Last known state</Text>}
      {error && !offline && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {seat.funding?.issue && <Text accessibilityRole="alert" style={styles.error}>{seat.funding.issue}</Text>}
      {result ? <Result {...props} /> : seat.funding &&
        (seat.funding.phase === 'broadcast' || seat.funding.phase === 'delegating') ? (
        <>
          <Text style={styles.title} accessibilityLiveRegion="polite">
            {seat.funding.phase === 'broadcast' ? 'Confirming both stakes' : 'Stakes locked'}
          </Text>
          <Text style={styles.note}>
            {seat.funding.phase === 'broadcast' ? 'Waiting for Solana devnet confirmation.'
              : 'Opening your private MagicBlock round. Reopen Arena to resume.'}
          </Text>
          <ChunkyButton label="Check status" variant="grey" disabled={busy || offline}
            onPress={() => onAction({ action: 'retry', id })} />
        </>
      ) : (
        <>
          <View style={styles.row}>
            <Text style={styles.value}>SOL-PERP</Text>
            <Text style={styles.timer}>{countdown && countdown > 0 ? `Starts in ${countdown}s` : seconds + 's'}</Text>
          </View>
          <Text style={styles.note}>Phoenix · 1s marks · {arenaPot(stake)} {seat.funding ? 'test' : 'paper'} USDC pot</Text>
          {tick < 0 ? (
            <Text style={styles.note} accessibilityLiveRegion="polite">
              {startsAt === null ? 'Connecting to Phoenix…' : 'Waiting for the opening mark…'}
            </Text>
          ) : <MarkChart prices={prices} />}
          <View style={styles.row}>
            <Score label="Paper equity" equity={game.equity} />
            <Text style={styles.note}>
              {ENTRY_LIMIT - entries} {ENTRY_LIMIT - entries === 1 ? 'entry' : 'entries'} left · {LEVERAGE}×
            </Text>
          </View>
          <Text style={styles.note} accessibilityLiveRegion="polite">{info}</Text>
          <View style={styles.row}>
            <ChunkyButton
              label={side ? 'Close' : 'Long'}
              variant={side ? 'primary' : 'green'}
              style={styles.half}
              disabled={locked || (!side && out)}
              onPress={() => move(side ? 'close' : 'long')}
            />
            <ChunkyButton
              label={side ? 'Reverse' : 'Short'}
              variant={side ? 'grey' : 'red'}
              style={styles.half}
              disabled={locked || out}
              onPress={() => move(side ? 'reverse' : 'short')}
            />
          </View>
          <ChunkyButton
            label="Forfeit" variant="grey" size="compact"
            disabled={busy || offline} onPress={() => setConfirm(true)}
          />
          <ConfirmDialog
            visible={confirm} title="Forfeit match?" tone="negative"
            message="Your opponent wins the pot. Leaving this screen alone keeps your position open."
            confirmLabel="Forfeit" cancelLabel="Keep playing" confirmDisabled={busy || offline}
            onCancel={() => setConfirm(false)}
            onConfirm={() => { setConfirm(false); onAction({ action: 'forfeit', id }); }}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.panel, backgroundColor: light.sheet, padding: spacing.md, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.xs },
  score: { gap: spacing.xxs, maxWidth: '100%' },
  half: { flex: 1 },
  title: { ...typography.cardHeading, color: light.text },
  timer: { ...interfaceType.figureLead, color: light.link },
  value: { ...interfaceType.figureLead, color: light.text },
  note: { ...typography.bodyCompact, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  error: { ...typography.bodyCompact, color: colors.negative },
});
