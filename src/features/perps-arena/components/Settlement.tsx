import { StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { decimal, stakeUnits } from '@/integrations/perps-arena/funds';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { interfaceType, light, radii, spacing } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';

type Props = {
  seat: Extract<ArenaSeat, { phase: 'game' }>;
  now: number;
  busy: boolean;
  offline: boolean;
  onAction: (action: ArenaAction) => void;
};

export function Settlement({ seat, now, busy, offline, onAction }: Props) {
  const { funding: f, id, stake, game: { result } } = seat;
  if (!f || !result) return null;
  const refund = result.outcome === 'void' || result.outcome === 'tie';
  const due = stakeUnits(stake) * (refund ? 1n : result.outcome === 'win' ? 2n : 0n);
  const seconds = Math.max(0, Math.ceil((result.until - now) / 1_000));
  const voting = f.phase === 'result' && seconds > 0;
  const paid = f.phase === 'paid';
  const gross = f.payout ?? String(due);
  const label = paid ? 'Balance updated' : f.phase === 'refresh' ? 'Updating wallet'
    : voting ? 'Settling in ' + seconds + 's' : refund ? 'Refund pending' : 'Settling match';
  const again = result.requested && result.invited;
  const disabled = offline || busy;
  return (
    <View style={styles.stack}>
      <View style={styles.payment}>
        <Text style={styles.note}>{refund ? 'Refund' : 'Payout'}</Text>
        <Text style={styles.amount}>{decimal(gross)} test USDC</Text>
        <Text style={styles.status} accessibilityLiveRegion={voting ? 'none' : 'polite'}>{label}</Text>
      </View>
      {paid ? (
        <>
          <Text style={styles.note}>Available · {decimal(f.usdc!)} USDC · {decimal(f.lamports!, 9)} SOL</Text>
          <Text style={styles.note}>Cost before rent rebates · {decimal(f.cost!, 9)} SOL</Text>
          {again && (f.reviewed ? <Text style={styles.note}>Waiting for your opponent to review a new stake.</Text> : (
            <ChunkyButton label="Review new stake" disabled={disabled} onPress={() => onAction({ action: 'rematch', id })} />
          ))}
          <ChunkyButton label="Back to lobby" disabled={disabled} variant={again ? 'grey' : 'primary'}
            onPress={() => onAction({ action: 'dismiss', id })} />
        </>
      ) : voting ? (
        <>
          {result.requested ? <Text style={styles.note}>Waiting for your opponent. This stake settles first.</Text>
            : result.outcome !== 'void' && (
              <ChunkyButton label={result.invited ? 'Accept rematch' : 'Rematch'} disabled={disabled}
                onPress={() => onAction({ action: 'rematch', id })} />
            )}
          <ChunkyButton label="Settle now" variant="grey" disabled={disabled}
            onPress={() => onAction({ action: 'finish', id })} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  payment: { gap: spacing.xxs, padding: spacing.md, borderRadius: radii.md, backgroundColor: light.fieldFill },
  note: { ...interfaceType.figureFootnote, color: light.textSecondary },
  amount: { ...interfaceType.figureLead, color: light.text },
  status: { ...interfaceType.figureStrong, color: light.link },
});
