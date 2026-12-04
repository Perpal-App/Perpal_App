import { Alert } from 'react-native';

import { formatTokenAmount } from '@/features/portfolio/components/withdrawalAssets';
import type { PhoenixReleaseRequirement } from '@/features/portfolio/components/directWithdrawPanelSupport';
import { PHOENIX_MINIMUM_WITHDRAWAL_BASE_UNITS } from '@/integrations/perps/phoenix/phoenixWithdrawal';

export function showPhoenixReleaseConfirmation(input: {
  readonly feeBaseUnits: bigint;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly release: PhoenixReleaseRequirement;
}): void {
  const amountLabel = `${formatTokenAmount(input.release.amountBaseUnits, 6)} USDC`;
  const creditedBaseUnits = input.release.amountBaseUnits > input.feeBaseUnits
    ? input.release.amountBaseUnits - input.feeBaseUnits
    : 0n;
  const message = input.release.kind === 'resume'
    ? `An earlier ${amountLabel} Phoenix request is still pending. ` +
      'Resume the same request, then review the Solana transfer.'
    : `Phoenix request: ${amountLabel}\n` +
      `Available after release: ${formatTokenAmount(creditedBaseUnits, 6)} USDC\n` +
      `Required shortfall: ${formatTokenAmount(input.release.shortfallBaseUnits, 6)} USDC\n` +
      `Withdrawal fee: ${formatTokenAmount(input.feeBaseUnits, 6)} USDC\n` +
      `Network fee: up to 0.00001 SOL\n\n` +
      (input.release.amountBaseUnits > input.release.shortfallBaseUnits
        ? `Phoenix requires at least ${formatTokenAmount(
          PHOENIX_MINIMUM_WITHDRAWAL_BASE_UNITS,
          6,
        )} USDC per release. `
        : '') +
      'When the USDC is available in Perpal, review the destination and network fee before signing.';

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
