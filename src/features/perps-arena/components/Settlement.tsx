import { StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { decimal, stakeUnits } from '@/integrations/perps-arena/funds';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { colors, interfaceType, spacing, typography } from '@/theme/tokens';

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
  const delta = BigInt(gross) - stakeUnits(stake);
  const label = paid ? 'Balance updated' : f.phase === 'refresh' ? 'Updating wallet'
    : voting ? 'Settling in ' + seconds + 's' : refund ? 'Refund pending' : 'Settling match';
  const again = result.requested && result.invited;
  const disabled = offline || busy;
  return (
    <View style={styles.stack}>
      <Text style={styles.amount}>{decimal(gross)} USDC {paid ? 'received' : refund ? 'refund due' : 'due'}</Text>
      <Text style={styles.note}>
        Net change · {delta > 0n ? '+' : delta < 0n ? '−' : ''}{decimal(String(delta < 0n ? -delta : delta))} test USDC
      </Text>
      <Text style={styles.amount} accessibilityLiveRegion={voting ? 'none' : 'polite'}>{label}</Text>
      {paid ? (
        <>
          <Text style={styles.note}>Available · {decimal(f.usdc!)} USDC · {decimal(f.lamports!, 9)} SOL</Text>
          <Text style={styles.note}>Your share before any rent rebates · {decimal(f.cost!, 9)} SOL</Text>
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
          <ChunkyButton label="Finish" variant="grey" disabled={disabled}
            onPress={() => onAction({ action: 'finish', id })} />
        </>
      ) : (
        <ChunkyButton label="Check status" disabled={disabled} variant="grey"
          onPress={() => onAction({ action: 'retry', id })} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.xs },
  note: { ...typography.bodyCompact, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  amount: { ...interfaceType.figureLead, color: colors.textPrimary },
});
