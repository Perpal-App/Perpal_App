import { Text, TextInput, View } from 'react-native';

import { ActionButton } from '@/components/ui/ActionButton';
import type { WithdrawalOption } from '@/features/portfolio/components/directWithdrawPanelSupport';
import { WithdrawalTokenSelector } from '@/features/portfolio/components/WithdrawalTokenSelector';
import {
  WITHDRAW_RADIUS,
  withdrawSheetStyles as styles,
} from '@/features/portfolio/components/withdrawSheetStyles';
import type { DirectWithdrawalPhase } from '@/features/portfolio/hooks/useDirectWithdrawalRecovery';
import { colors } from '@/theme/tokens';

export function DirectWithdrawForm({
  addressPlaceholder,
  amount,
  amountHint,
  disabled,
  externalAddress,
  maxDisabled,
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
  readonly addressPlaceholder: string;
  readonly amount: string;
  /** Gross source balance and provider fee when the field itself is the net destination amount. */
  readonly amountHint?: string;
  /** True while there is no selected asset to withdraw. */
  readonly disabled: boolean;
  readonly externalAddress: string;
  /**
   * True when there is no balance to fill in. Kept apart from `disabled` because Max only reads the
   * selected token; a destination the review still needs is no reason to refuse to fill the amount.
   */
  readonly maxDisabled: boolean;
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
  return (
    <View style={styles.panel}>
      <View style={styles.amountRow}>
        <TextInput
          accessibilityLabel={`${symbol} withdrawal amount`}
          editable={!running}
          inputMode="decimal"
          onChangeText={onAmountChange}
          placeholder="0.00"
          placeholderTextColor={colors.textMuted}
          style={[styles.input, styles.amountInput]}
          value={amount}
        />
        <WithdrawalTokenSelector
          disabled={(running && phase !== 'pending') || tokens.length === 0}
          onSelect={onTokenChange}
          selectedMint={selectedId}
          symbol={symbol}
          tokens={tokens}
        />
        <ActionButton
          accessibilityHint="Fills the amount with everything available to withdraw"
          disabled={maxDisabled || running}
          label="Max"
          onPress={onMax}
          radius={WITHDRAW_RADIUS}
          style={styles.max}
          tone="neutral"
        />
      </View>

      {amountHint === undefined ? null : (
        <Text style={styles.note}>{amountHint}</Text>
      )}

      <TextInput
        accessibilityLabel="Destination Solana address"
        autoCapitalize="none"
        autoCorrect={false}
        editable={!running}
        onChangeText={onExternalAddress}
        placeholder={addressPlaceholder}
        placeholderTextColor={colors.textSecondary}
        style={styles.input}
        value={externalAddress}
      />

      <ActionButton
        disabled={disabled || running}
        label={ctaLabel(phase)}
        loading={
          phase === 'preparing' ||
          phase === 'submitting' ||
          phase === 'pending'
        }
        onPress={onReview}
        radius={WITHDRAW_RADIUS}
        style={styles.cta}
      />
    </View>
  );
}

/**
 * What the primary action says at each stage.
 *
 * `submitting` is still listed even though the review takes over the screen before signing: a recovered
 * withdrawal can land the panel in that phase without the review ever having been on screen.
 */
function ctaLabel(phase: DirectWithdrawalPhase): string {
  if (phase === 'pending') return 'Withdrawal confirming';
  if (phase === 'preparing') return 'Checking fees';
  if (phase === 'submitting') return 'Submitting withdrawal';
  return 'Review withdrawal';
}
