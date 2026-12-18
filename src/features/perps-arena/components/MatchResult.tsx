import { StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { interfaceType, light, radii, spacing, typography } from '@/theme/tokens';

import type { MatchProps } from './LiveMatch';
import { PnlRow } from './PnlRow';
import { Settlement } from './Settlement';

const outcomes = { win: 'You won', loss: 'Opponent won', tie: 'Draw', void: 'Round void' };

export function MatchResult(props: MatchProps & { pot: string }) {
  const { seat, now, busy, offline, onAction, pot } = props;
  const { id, game, stake } = seat;
  const { result } = game;
  if (!result) return null;
  const seconds = Math.max(0, Math.ceil((result.until - now) / 1_000));
  const canReplay = result.reason !== 'feed' && seconds > 0;
  const message = result.reason === 'feed' ? 'A verified final score was unavailable.'
    : result.reason === 'receipt' ? 'Scores recovered from the payout.'
    : result.reason === 'forfeit' ? (result.outcome === 'win' ? 'Your opponent forfeited.' : 'You forfeited.')
    : result.outcome === 'tie' ? 'Equal PnL. Both stakes are returned.' : null;
  return (
    <View style={styles.card}>
      <Text style={styles.note}>{pot}</Text>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
        {outcomes[result.outcome]}
      </Text>
      {!!message && <Text style={styles.note}>{message}</Text>}
      {result.reason !== 'feed' && <PnlRow game={game} />}
      {seat.funding ? <Settlement {...props} /> : (
        <>
          {seat.record !== 'paper' && (
            <Text accessibilityLiveRegion="polite" style={styles.note}>
              {seat.record === 'confirmed' ? 'Match confirmed on MagicBlock PER' : 'MagicBlock record pending'}
            </Text>
          )}
          {canReplay && (
            <>
              <Text style={styles.note}>
                {result.requested ? 'Waiting for opponent' : result.invited ? 'Opponent wants a rematch' : 'Rematch available'}
                {' · '}{seconds}s
              </Text>
              {!result.requested && (
                <ChunkyButton label={'Rematch · ' + stake + ' USDC'} disabled={busy || offline}
                  onPress={() => onAction({ action: 'rematch', id })} />
              )}
            </>
          )}
          <ChunkyButton label={canReplay ? 'Finish' : 'Back to lobby'} disabled={busy || offline}
            variant={canReplay ? 'grey' : 'primary'} onPress={() => onAction({ action: 'finish', id })} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.panel, backgroundColor: light.sheet, padding: spacing.md, gap: spacing.sm },
  title: { ...typography.cardHeading, color: light.text },
  note: { ...interfaceType.body, color: light.textSecondary },
});
