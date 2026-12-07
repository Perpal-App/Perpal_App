import { StyleSheet, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import type { PhoenixOrderPhase } from '@/features/trade/hooks/usePhoenixOrderFlow';
import type { PhoenixOrderSide } from '@/integrations/perps/phoenix/phoenixOrder';
import { spacing } from '@/theme/tokens';

/** A disabled button never reaches its handler. */
const noop = () => undefined;

/**
 * The ticket's one action, and the reader's explicit confirmation: pressing it places the order.
 *
 * It names the side being opened — `Long` or `Short`, in the side's raised green or red. The leverage is
 * the ticket's own row above it. While the ticket cannot place, its label says why (`Enter an amount`,
 * `Minimum position $10`) at the exact spot the reader reaches for, greyed out. While the order is being
 * priced and signed it holds its place and shows the loader.
 */
export function TicketPrimaryAction({
  block,
  cannotFund,
  firstTradeAction,
  onPlace,
  onRequestFunding,
  phase,
  recoveryPending,
  review,
  side,
}: {
  /** Why the order cannot be placed, as the button's label, or `null` when it can. */
  readonly block: string | null;
  readonly cannotFund: boolean;
  readonly firstTradeAction?: 'activate' | 'review' | undefined;
  readonly onPlace: () => void;
  readonly onRequestFunding?: (() => void) | undefined;
  readonly phase: PhoenixOrderPhase;
  /** Phoenix is still settling a transaction. */
  readonly recoveryPending: boolean;
  readonly review: boolean;
  readonly side: PhoenixOrderSide;
}) {
  const variant = side === 'long' ? 'green' : 'red';
  if (recoveryPending || phase === 'indexing') {
    return <ChunkyButton disabled label={firstTradeAction === undefined ? 'Settling transaction' : 'Activating Phoenix'} loading onPress={noop} variant="neutral" />;
  }

  if (cannotFund) {
    // The block and its remedy on one line: the reason takes the room, `Add funds` is the only press.
    return (
      <View style={styles.pair}>
        <ChunkyButton disabled label="Insufficient funds" onPress={noop} style={styles.grow} variant="red" />
        {onRequestFunding === undefined ? null : (
          <ChunkyButton accessibilityHint="Shows your wallet address" label="Add funds" onPress={onRequestFunding} />
        )}
      </View>
    );
  }

  const busy = phase === 'preparing' || phase === 'submitting';
  const reviewing = firstTradeAction === 'review' || review;
  const label = firstTradeAction === 'activate' ? 'Activate Phoenix'
    : reviewing ? 'Review order' : side === 'long' ? 'Long' : 'Short';
  return (
    <ChunkyButton
      {...(block === null && firstTradeAction === undefined && !reviewing ? { accessibilityHint: 'Places this order' } : {})}
      accessibilityLabel={block ?? (firstTradeAction === undefined && !reviewing ? `Place ${side}` : label)}
      disabled={block !== null}
      label={block ?? label}
      loading={busy}
      onPress={onPlace}
      variant={variant}
    />
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: spacing.sm },
  grow: { flex: 1 },
});
