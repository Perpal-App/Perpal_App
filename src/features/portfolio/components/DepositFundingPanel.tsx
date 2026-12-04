import { useState } from 'react';
import { Text, View } from 'react-native';

import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { FastPacificaFundingPanel } from '@/features/portfolio/components/FastPacificaFundingPanel';
import { withdrawSheetStyles } from '@/features/portfolio/components/withdrawSheetStyles';

export function DepositFundingPanel({
  balances,
  onBalancesChanged,
  onPacificaRefresh,
}: {
  readonly balances: WalletBalances | null;
  readonly onBalancesChanged: () => void;
  readonly onPacificaRefresh: () => void;
}) {
  const [reviewing, setReviewing] = useState(false);

  return (
    <View style={withdrawSheetStyles.stack}>
      {reviewing ? null : (
        <Text accessibilityRole="header" style={withdrawSheetStyles.title}>Deposit to trading</Text>
      )}
      <FastPacificaFundingPanel
        balances={balances}
        onBalancesChanged={onBalancesChanged}
        onPacificaRefresh={onPacificaRefresh}
        onReviewingChange={setReviewing}
      />
    </View>
  );
}
