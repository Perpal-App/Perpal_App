import { StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { colors, spacing, typography } from '@/theme/tokens';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { decimal, FEE_CAP, FUNDING_FEE, SETTLEMENT_FEE } from '@/integrations/perps-arena/funds';
import type { ArenaAction } from '../hooks/useArenaLobby';

type Props = {
  seat: Extract<ArenaSeat, { phase: 'paired' }>;
  now: number;
  busy: boolean;
  onAction: (action: ArenaAction) => void;
};

export function StakeApproval({ seat, now, busy, onAction }: Props) {
  const { funding: f, id, agreed, stake, revision } = seat;
  if (!f) return null;
  const q = f.quote;
  if (!q || f.phase !== 'review') return (
    <View style={styles.stack}>
      <Text accessibilityLiveRegion="polite" style={styles.note}>{f.issue ?? 'Preparing a devnet quote…'}</Text>
      {f.phase === 'failed' && (
        <ChunkyButton label="Request fresh quote" disabled={busy} onPress={() => onAction({ action: 'retry', id })} />
      )}
    </View>
  );
  const other = q.pair[q.index === 0 ? 1 : 0].wallet;
  const seconds = Math.max(0, Math.ceil((q.expires * 1_000 - now) / 1_000));
  const reserve = decimal(String(q.index === 0 ? FEE_CAP : FEE_CAP / 2), 9);
  const fees = decimal(String((FUNDING_FEE + SETTLEMENT_FEE) / 2), 9);
  return (
    <View style={styles.stack}>
      <Text selectable accessibilityLabel={'Opponent ' + other} style={styles.note}>
        Opponent · {other.slice(0, 6)}…{other.slice(-6)}
      </Text>
      <Text style={styles.note}>Maximum loss · {stake} test USDC plus network costs. Ties and voids return your stake.</Text>
      <Text style={styles.note}>
        {q.index === 0 ? 'You advance' : 'Your opponent advances'} the funding fee. Allow up to {reserve} devnet SOL.
        {' '}Base fees per player · {fees} SOL, plus rollup costs. Unused reserves return after settlement.
      </Text>
      <Text style={styles.note}>
        One approval covers this round. Keep your USDC account open for payout. If no result reaches
        Solana within 3 minutes of funding, both stakes can be refunded.
      </Text>
      <Text style={styles.strong} accessibilityLiveRegion="polite">
        {agreed ? 'Approved · Waiting for opponent' : seat.opponentAgreed ? 'Opponent approved' : 'Both signatures required'}
      </Text>
      <Text style={styles.note}>Quote expires in {seconds}s</Text>
      {!agreed && (
        <ChunkyButton
          label={`Stake ${stake} USDC`}
          accessibilityHint="Sign one joint devnet transaction. The game starts once both stakes are locked."
          disabled={seconds <= 3}
          loading={busy}
          onPress={() => onAction({ action: 'ready', id, revision })}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.xs },
  note: { ...typography.bodyCompact, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  strong: { ...typography.bodyCompact, color: colors.textPrimary },
});
