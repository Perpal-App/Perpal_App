import { StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { DetailRows, type DetailRow } from '@/features/portfolio/fields';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { decimal, FEE_CAP } from '@/integrations/perps-arena/funds';
import { textCap } from '@/theme/density';
import { colors, interfaceType, radii, spacing } from '@/theme/tokens';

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
 * emphasised last row, and once you have signed one line saying the opponent is next. Problems are toasts. Every
 * figure is the server's quote and the funding constants (`funds.ts`); while the quote is prepared the rows
 * hold their place with placeholders. The action is the card's own button (`StakeButton`).
 */
export function StakeApproval({ seat, now, unit }: { readonly seat: Paired; readonly now: number; readonly unit: string }) {
  const f = seat.funding;
  if (!f) return null;
  const q = f.phase === 'review' ? f.quote : null;
  const seconds = quoteSeconds(seat, now);
  // Only what decides the signature: the most you can lose, the SOL you may have to hold for fees (your
  // reserve under the quote; unused SOL comes back), and how long the quote lasts. Stake and prize are the tiles above.
  const rows: DetailRow[] = [
    { label: 'Most you can lose', value: `${seat.stake} ${unit}` },
    { label: 'Fees', value: q ? `Up to ${decimal(String(q.index === 0 ? FEE_CAP : FEE_CAP / 2), 9)} SOL` : null },
    { label: 'Quote expires', value: seconds === null ? null : `${seconds} s`, emphasis: true },
  ];
  return (
    <View style={styles.stack}>
      <View style={styles.panel}><DetailRows rows={rows} /></View>
      {seat.agreed ? (
        <Text accessibilityLiveRegion="polite" maxFontSizeMultiplier={textCap(1.2)} style={styles.note}>
          Waiting for your opponent to sign.
        </Text>
      ) : null}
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
  note: { ...interfaceType.caption, color: colors.textSecondary, textAlign: 'center' },
});
