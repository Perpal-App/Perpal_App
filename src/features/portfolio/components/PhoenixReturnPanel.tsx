import { useEffect, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { readAppConfig } from '@/config/appConfig';
import { parseAmount } from '@/domain/money/amount';
import { AmountField } from '@/features/portfolio/components/cardForm/AmountField';
import { PhoenixPendingReleaseCard } from '@/features/portfolio/components/PhoenixPendingReleaseCard';
import { formatSol } from '@/features/portfolio/components/walletSwapPresentation';
import { formatTokenAmount } from '@/features/portfolio/components/withdrawalAssets';
import { WithdrawReviewStep } from '@/features/portfolio/components/WithdrawReviewStep';
import { usePhoenixWithdrawalFee } from '@/features/portfolio/hooks/usePhoenixWithdrawalFee';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';
import { ensurePhoenixCollateralInWallet } from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { readSwapTokenAccount, readTokenAccountRent } from '@/integrations/solana/stablecoinSwapBalances';
import { closeActionCard } from '@/storage/actionCard';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import { spacing } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

type ReturnPlan = {
  readonly owner: string;
  readonly gross: bigint;
  readonly fee: bigint;
  readonly rent: bigint;
  readonly expiresAtMs: number;
};

export function PhoenixReturnPanel({ snapshot, onBalancesChanged, onPhoenixRefresh }: {
  readonly snapshot: PhoenixPortfolioSnapshot | null;
  readonly onBalancesChanged: () => void;
  readonly onPhoenixRefresh: () => void;
}) {
  const config = readAppConfig();
  const session = useTradingSession();
  const owner = session.mainWalletAddress;
  const signer = session.signer;
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const rpcUrl = config.ok ? config.value.api.rpcUrl : '';
  const mint = config.ok ? config.value.perps.usdcMint : '';
  const grossAvailable = snapshot === null ? null : parseAmount(snapshot.availableToWithdraw, 6).baseUnits;
  const terms = usePhoenixWithdrawalFee(apiOrigin, rpcUrl, signer, (grossAvailable ?? 0n) > 0n);
  const fee = terms.feeBaseUnits;
  const available = grossAvailable === 0n ? 0n : grossAvailable === null || fee === null ? null
    : grossAvailable > fee ? grossAvailable - fee : 0n;
  const [value, setValue] = useState('');
  const [plan, setPlan] = useState<ReturnPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const entered = amount(value);
  useEffect(() => () => request.current?.abort(), [owner]);

  const review = async () => {
    if (request.current !== null || owner === null || signer === null || entered <= 0n || grossAvailable === null) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    Keyboard.dismiss();
    const rpc = { rpcUrl, signer, signal: controller.signal };
    try {
      const [current, wallet] = await Promise.all([
        terms.refresh(controller.signal),
        readSwapTokenAccount({ ...rpc, owner, mint, decimals: 6 }),
      ]);
      const gross = entered + current.feeBaseUnits;
      if (current.queued) throw new Error('Phoenix withdrawals queued.');
      if (gross > grossAvailable) throw new Error('Not enough free collateral.');
      const rent = wallet.exists ? 0n : await readTokenAccountRent(rpc);
      if (!controller.signal.aborted) setPlan({ owner, gross, fee: current.feeBaseUnits, rent, expiresAtMs: Date.now() + 45_000 });
    } catch (cause) {
      if (!controller.signal.aborted) showAppToast({ outcome: 'error', message: toastReason(cause, 'Couldn’t review the release.') });
    } finally {
      request.current = null;
      setBusy(false);
    }
  };

  const confirm = async (confirmed: ReturnPlan) => {
    if (request.current !== null || signer === null || owner !== confirmed.owner) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    const stopReturning = showAppProgressToast('Returning USDC…');
    try {
      await ensurePhoenixCollateralInWallet(null, {
        account: owner, feePayer: owner, apiOrigin, mint, rpcUrl, signer, signal: controller.signal,
        publicSigner: session.phoenixSigner, reviewedGross: confirmed.gross,
        reviewedFeeBaseUnits: confirmed.fee, destinationRentLamports: confirmed.rent,
        reviewedUntilMs: confirmed.expiresAtMs,
      });
      stopReturning();
      if (controller.signal.aborted) return;
      showAppToast({ outcome: 'success', message: 'USDC returned to wallet' });
      closeActionCard();
    } catch (cause) {
      stopReturning();
      if (controller.signal.aborted) return;
      setPlan(null);
      showAppToast({ outcome: 'error', message: toastReason(cause, 'Couldn’t confirm the release.') });
    } finally {
      request.current = null;
      setBusy(false);
      onBalancesChanged();
      onPhoenixRefresh();
    }
  };

  if (plan !== null && plan.owner === owner) {
    return (
      <WithdrawReviewStep
        confirmLabel="Return to wallet"
        confirming={busy}
        headline={usdc(plan.gross - plan.fee)}
        onBack={() => setPlan(null)}
        onConfirm={() => void confirm(plan)}
        recipient={plan.owner}
        rows={[
          { label: 'From Phoenix', value: usdc(plan.gross) },
          { label: 'Withdrawal fee', value: usdc(plan.fee) },
          { label: 'Max network fee', value: PHOENIX_NETWORK_FEE_CAP_TEXT },
          ...(plan.rent === 0n ? [] : [{ label: 'Token account rent', value: formatSol(plan.rent) }]),
        ]}
        title="Return to wallet"
      />
    );
  }
  return (
    <View style={{ gap: spacing.sm }}>
      <PhoenixPendingReleaseCard main onBalancesChanged={onBalancesChanged} onPhoenixRefresh={onPhoenixRefresh} />
      <AmountField
        accessibilityLabel="USDC to return to your wallet"
        available={available === null ? null : `Available ${usdc(available)}`}
        decimals={6}
        editable={!busy}
        label="Return USDC"
        maxDisabled={busy || available === null || available === 0n}
        onChange={setValue}
        onMax={() => { if (available !== null) setValue(formatTokenAmount(available, 6)); }}
        token={null}
        value={value}
      />
      <ChunkyButton
        disabled={busy || entered <= 0n || grossAvailable === null || available === 0n}
        label={available === 0n ? 'No collateral available' : 'Review return'}
        loading={busy}
        onPress={() => void review()}
      />
    </View>
  );
}

function usdc(value: bigint): string {
  return `${formatTokenAmount(value, 6)} USDC`;
}

function amount(value: string): bigint {
  try { return parseAmount(value, 6).baseUnits; } catch { return 0n; }
}
