import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  DepositPlusIcon,
  ReceiveArrowIcon,
  SwapIcon,
  WithdrawArrowIcon,
} from '@/assets/svg/FundingActionIcons';
import { RaisedChip } from '@/components/ui/RaisedChip';
import { colors, interfaceType, spacing } from '@/theme/tokens';

export type FundingAction = 'receive' | 'deposit' | 'swap' | 'withdraw';

/**
 * `RaisedChip` adds hit slop around each 44pt visual control.
 */
const CHIP_HEIGHT = 44;
const GLYPH_SIZE = 16;

/**
 * Funding actions grow with their labels and wrap as the column narrows.
 */
export function FundingActions({
  onAction,
}: {
  readonly onAction: (action: FundingAction) => void;
}) {
  return (
    <View accessibilityRole="toolbar" style={styles.row}>
      <ActionChip
        hint="Shows your Solana address and QR code"
        icon={<ReceiveArrowIcon size={GLYPH_SIZE} />}
        label="Receive"
        onPress={() => onAction('receive')}
      />
      <ActionChip
        hint="Moves available USDC into trading"
        icon={<DepositPlusIcon size={GLYPH_SIZE} />}
        label="Fund trades"
        onPress={() => onAction('deposit')}
      />
      <ActionChip
        hint="Opens the swap options"
        icon={<SwapIcon size={GLYPH_SIZE} />}
        label="Swap"
        onPress={() => onAction('swap')}
      />
      <ActionChip
        hint="Sends funds to a Solana address"
        icon={<WithdrawArrowIcon size={GLYPH_SIZE} />}
        label="Withdraw"
        onPress={() => onAction('withdraw')}
      />
    </View>
  );
}

function ActionChip({
  hint,
  icon,
  label,
  onPress,
}: {
  readonly hint: string;
  readonly icon: ReactNode;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <RaisedChip
      accessibilityHint={hint}
      accessibilityLabel={label}
      onPress={onPress}
      pressEffect="gooey"
      style={styles.chip}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        {icon}
      </View>
      <Text style={styles.label}>
        {label}
      </Text>
    </RaisedChip>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  // `flexBasis: 'auto'` with `flexGrow` and no shrink: each chip starts at its own content width,
  // shares whatever is left over, and moves to the next line rather than compressing its label.
  chip: {
    minHeight: CHIP_HEIGHT,
    flexGrow: 1,
    flexBasis: 'auto',
    flexShrink: 0,
  },
  label: { ...interfaceType.controlCompact, color: colors.textPrimary },
});
