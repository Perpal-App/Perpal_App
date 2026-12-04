import { Alert } from 'react-native';

import { formatTokenAmount } from '@/features/portfolio/components/withdrawalAssets';
import type { PhoenixReleaseRequirement } from '@/features/portfolio/components/directWithdrawPanelSupport';
import { PHOENIX_MINIMUM_WITHDRAWAL_BASE_UNITS } from '@/integrations/perps/phoenix/phoenixWithdrawal';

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
      `Network fee: up to 0.00001 SOL\n\n` +
      (release.amountBaseUnits > release.shortfallBaseUnits + release.feeBaseUnits
        ? `This release has a ${formatTokenAmount(PHOENIX_MINIMUM_WITHDRAWAL_BASE_UNITS, 6)} USDC minimum. `
        : '') +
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
