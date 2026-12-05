import { StyleSheet, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { AddressField } from '@/features/portfolio/components/cardForm/AddressField';
import { AmountField } from '@/features/portfolio/components/cardForm/AmountField';
import type { WithdrawalOption } from '@/features/portfolio/components/directWithdrawPanelSupport';
import { WithdrawalTokenSelector } from '@/features/portfolio/components/WithdrawalTokenSelector';
import type { DirectWithdrawalPhase } from '@/features/portfolio/hooks/useDirectWithdrawalRecovery';
import type { TokenMetadataMap } from '@/integrations/solana/tokenMetadata';
import { spacing } from '@/theme/tokens';

/**
 * The Send card's form: the amount, the destination, and one action, built from the shared card
 * fields so every card form lines up the same way. Each field keeps its height whatever it holds,
 * so loading a balance or pasting an address never moves the card. The action is the app's primary.
 */
export function DirectWithdrawForm({
  action = null,
  addressPlaceholder,
  amount,
  available,
  disabled,
  externalAddress,
  maxDisabled,
  metadata,
  onAmountChange,
  onExternalAddress,
  onMax,
  onReview,
  onTokenChange,
  phase,
  running,
  selectedId,
  symbol,
  tokens,
}: {
  /** Replaces Review when there is nothing to send (Add funds, Try again); the fields stay, locked. */
  readonly action?: { readonly label: string; readonly onPress: () => void } | null;
  readonly addressPlaceholder: string;
  readonly amount: string;
  /** What can be sent, already formatted with its symbol; null while balances load. */
  readonly available: string | null;
  /** True while there is no selected asset to send. */
  readonly disabled: boolean;
  readonly externalAddress: string;
  /** True when there is no balance to fill in. */
  readonly maxDisabled: boolean;
  /** Token logos, from the wallet's metadata read. */
  readonly metadata: TokenMetadataMap | null;
  readonly onAmountChange: (value: string) => void;
  readonly onExternalAddress: (value: string) => void;
  readonly onMax: () => void;
  readonly onReview: () => void;
  readonly onTokenChange: (id: string) => void;
  readonly phase: DirectWithdrawalPhase;
  readonly running: boolean;
  readonly selectedId: string;
  readonly symbol: string;
  readonly tokens: readonly WithdrawalOption[];
}) {
  // With nothing to send the fields stay in place, locked, so the card keeps its shape.
  const locked = running || action !== null;
  return (
    <View style={styles.form}>
      <AmountField
        accessibilityLabel={`${symbol} amount to send`}
        available={available}
        decimals={tokens.find((token) => token.id === selectedId)?.asset.decimals ?? null}
        editable={!locked}
        label="You send"
        maxDisabled={maxDisabled || locked}
        onChange={onAmountChange}
        onMax={onMax}
        token={(
          <WithdrawalTokenSelector
            disabled={(running && phase !== 'pending') || tokens.length === 0}
            metadata={metadata}
            onSelect={onTokenChange}
            selectedMint={selectedId}
            symbol={symbol}
            tokens={tokens}
          />
        )}
        value={amount}
      />
      <AddressField
        editable={!locked}
        label="To"
        onChange={onExternalAddress}
        placeholder={addressPlaceholder}
        value={externalAddress}
      />
      <ChunkyButton
        disabled={action === null && (disabled || running)}
        label={action?.label ?? ctaLabel(phase)}
        loading={action === null && (phase === 'preparing' || phase === 'submitting' || phase === 'pending')}
        onPress={action?.onPress ?? onReview}
        style={styles.action}
      />
    </View>
  );
}

/**
 * What the primary action says at each stage. `submitting` is listed because a recovered send can land
 * the panel in that phase without the review ever having been on screen.
 */
function ctaLabel(phase: DirectWithdrawalPhase): string {
  if (phase === 'pending') return 'Confirming';
  if (phase === 'preparing') return 'Checking fees';
  if (phase === 'submitting') return 'Sending';
  return 'Review';
}

const styles = StyleSheet.create({
  // Fields sit close as one group; the action gets the wider gap, since it is a different decision.
  form: { gap: spacing.xs },
  action: { marginTop: spacing.sm },
});
