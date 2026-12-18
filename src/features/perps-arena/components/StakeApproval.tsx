import { StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { DetailRows, type DetailRow } from '@/features/portfolio/fields';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { decimal, FEE_CAP, FUNDING_FEE, SETTLEMENT_FEE } from '@/integrations/perps-arena/funds';
import { dp, textCap } from '@/theme/density';
import { colors, interfaceType, light, radii, spacing, typography } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';

type Paired = Extract<ArenaSeat, { phase: 'paired' }>;
/** The button stops this close to the quote's end, so a signature never lands on an expired quote. */
const CLOSE_MS = 3_000;

/** Seconds left on the stake quote, or null while it is being prepared. */
function quoteSeconds(seat: Paired, now: number): number | null {
  const q = seat.funding?.quote;
  if (!q || seat.funding?.phase !== 'review') return null;
  return Math.max(0, Math.ceil((q.expires * 1_000 - now) / 1_000));
}

/**
 * The review before staking on devnet, laid out like every review before money moves (`WithdrawReviewStep`):
 * one row per fact on the field grey, a clear label left and its value right, the quote's countdown as the
 * emphasised last row, then where the signatures stand on a chip and one line of what to keep in mind. Every
 * figure is the server's quote and the funding constants (`funds.ts`); while the quote is prepared the rows
 * hold their place with placeholders. The action is the card's own button (`StakeButton`).
 */
export function StakeApproval({ seat, now, unit }: { readonly seat: Paired; readonly now: number; readonly unit: string }) {
  const f = seat.funding;
  if (!f) return null;
  const q = f.phase === 'review' ? f.quote : null;
  const seconds = quoteSeconds(seat, now);
  const other = q ? q.pair[q.index === 0 ? 1 : 0].wallet : null;
  const rows: DetailRow[] = [
    other === null
      ? { label: 'Opponent', value: null }
      : { label: 'Opponent', value: `${other.slice(0, 4)}…${other.slice(-4)}`, copy: other },
    { label: 'Most you can lose', value: `${seat.stake} ${unit} + network costs` },
    { label: 'Funding fee', value: q ? (q.index === 0 ? 'You advance it' : 'Opponent advances it') : null },
    { label: 'SOL reserve', value: q ? `Up to ${decimal(String(q.index === 0 ? FEE_CAP : FEE_CAP / 2), 9)} SOL` : null },
    { label: 'Base fees', value: `${decimal(String((FUNDING_FEE + SETTLEMENT_FEE) / 2), 9)} SOL + rollup` },
    { label: 'Tie, void or no result', value: 'Stake returned' },
    { label: 'Quote expires', value: seconds === null ? null : `${seconds} s`, emphasis: true },
  ];
  const status = seat.agreed ? 'You signed · waiting for opponent'
    : seat.opponentAgreed ? 'Opponent signed · your turn' : 'Both players sign to start';
  return (
    <View style={styles.stack}>
      <View style={styles.panel}><DetailRows rows={rows} /></View>
      <View style={styles.statusRow}>
        <Text accessibilityLiveRegion="polite" maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1}
          style={[styles.status, seat.opponentAgreed && !seat.agreed && styles.statusTurn]}>
          {status}
        </Text>
      </View>
      {f.issue ? <Text accessibilityLiveRegion="polite" style={styles.note}>{f.issue}</Text> : (
        <Text style={styles.note}>One signature locks both stakes. Unused SOL and refunds return after settlement.</Text>
      )}
    </View>
  );
}

/** The stake action: the card's primary button, locked while the quote is prepared or about to expire. */
export function StakeButton({ seat, now, busy, onAction, unit }: {
  readonly seat: Paired;
  readonly now: number;
  readonly busy: boolean;
  readonly onAction: (action: ArenaAction) => void;
  readonly unit: string;
}) {
  if (!seat.funding || seat.agreed) return null;
  const seconds = quoteSeconds(seat, now);
  return (
    <ChunkyButton
      accessibilityHint="Signs one joint devnet transaction. The round starts once both stakes are locked."
      disabled={seconds === null || seconds * 1_000 <= CLOSE_MS}
      label={`Stake ${seat.stake} ${unit}`}
      loading={busy}
      onPress={() => onAction({ action: 'ready', id: seat.id, revision: seat.revision })}
      size="compact"
    />
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  // The field grey on the white card (white boxes and rows stand off it), 16 corners (24 less 8), 12 in.
  panel: { padding: spacing.sm, backgroundColor: colors.surfaceElevated, borderRadius: radii.md, borderCurve: 'continuous' },
  statusRow: { flexDirection: 'row', justifyContent: 'center' },
  // Where the signatures stand, on a white key with a hairline (neutral ink 16.9:1); your turn takes the violet
  // key (ink 6.4:1 on its fill) so it is the one thing to act on.
  status: {
    ...typography.bannerChip, flexShrink: 1, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: dp(4),
    borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: light.separator,
    backgroundColor: light.sheet, color: light.text,
  },
  statusTurn: { backgroundColor: light.filterKey.violet.fill, borderColor: light.filterKey.violet.lip, color: light.filterKey.violet.ink },
  note: { ...interfaceType.caption, color: colors.textSecondary, textAlign: 'center' },
});
