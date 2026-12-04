import { useState } from 'react';
import { Text, View } from 'react-native';

import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { FastPhoenixFundingPanel } from '@/features/portfolio/components/FastPhoenixFundingPanel';
import { withdrawSheetStyles } from '@/features/portfolio/components/withdrawSheetStyles';

export function DepositFundingPanel({
  balances,
  onBalancesChanged,
  onPhoenixRefresh,
}: {
  readonly balances: WalletBalances | null;
  readonly onBalancesChanged: () => void;
  readonly onPhoenixRefresh: () => void;
}) {
  const [reviewing, setReviewing] = useState(false);

  return (
    <View style={withdrawSheetStyles.stack}>
      {reviewing ? null : (
        <Text accessibilityRole="header" style={withdrawSheetStyles.title}>Deposit to trading</Text>
      )}
      <FastPhoenixFundingPanel
        balances={balances}
        onBalancesChanged={onBalancesChanged}
        onPhoenixRefresh={onPhoenixRefresh}
        onReviewingChange={setReviewing}
      />
    </View>
  );
}
