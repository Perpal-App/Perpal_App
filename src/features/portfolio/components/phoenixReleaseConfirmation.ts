import { Alert } from 'react-native';
import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';

import { formatTokenAmount } from '@/features/portfolio/components/withdrawalAssets';
import type { PhoenixReleaseRequirement } from '@/features/portfolio/components/directWithdrawPanelSupport';

export function showPhoenixReleaseConfirmation(input: {
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly release: PhoenixReleaseRequirement;
}): void {
  const { release } = input;
  const amountLabel = `${formatTokenAmount(release.amountBaseUnits, 6)} USDC`;
  const message = release.kind === 'resume'
    ? `An earlier ${amountLabel} Phoenix request is still pending. ` +
      'Resume the same request, then review the Solana transfer.'
    : `Phoenix request: ${amountLabel}\n` +
      `Available after release: ${formatTokenAmount(release.amountBaseUnits - release.feeBaseUnits, 6)} USDC\n` +
      `Required shortfall: ${formatTokenAmount(release.shortfallBaseUnits, 6)} USDC\n` +
      `Withdrawal fee: ${formatTokenAmount(release.feeBaseUnits, 6)} USDC\n` +
      `Network fee up to ${PHOENIX_NETWORK_FEE_CAP_TEXT}\n\n` +
      'Review the destination and transfer fee once the USDC is available.';

  Alert.alert(
    input.release.kind === 'resume' ? 'Resume USDC release?' : 'Release USDC from Phoenix?',
    message,
    [
      { text: 'Cancel', style: 'cancel', onPress: input.onCancel },
      {
        text: input.release.kind === 'resume' ? 'Resume and continue' : 'Release and continue',
        onPress: input.onConfirm,
      },
    ],
    { cancelable: false },
  );
}
