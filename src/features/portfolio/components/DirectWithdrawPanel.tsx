import { useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { PublicKey } from '@solana/web3.js';

import { readAppConfig } from '@/config/appConfig';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { DirectWithdrawForm } from '@/features/portfolio/components/DirectWithdrawForm';
import { PacificaPendingReleaseCard } from '@/features/portfolio/components/PacificaPendingReleaseCard';
import {
  formatTokenAmount,
  parseTokenAmount,
  spendableMaximum,
} from '@/features/portfolio/components/withdrawalAssets';
import {
  DIRECT_REVIEW_NOTE,
  directErrorMessage,
  directReviewRows,
  directWithdrawalOptions,
  emptyBalanceMessage,
  maxAmountMessage,
  pacificaReleaseRequirement,
  publicFeePayerAuthority,
  publicTransactionAuthority,
  shortAddress,
  walletAssetBalance,
  type PacificaReleaseRequirement,
  type WithdrawalOption,
} from '@/features/portfolio/components/directWithdrawPanelSupport';
import { withdrawSheetStyles } from '@/features/portfolio/components/withdrawSheetStyles';
import { WithdrawReviewStep } from '@/features/portfolio/components/WithdrawReviewStep';
import {
  useDirectWithdrawalRecovery,
  type DirectWithdrawalPhase,
} from '@/features/portfolio/hooks/useDirectWithdrawalRecovery';
import type { PacificaPortfolioSnapshot } from '@/integrations/perps/pacifica/pacificaPortfolio';
import { showPacificaReleaseConfirmation } from '@/features/portfolio/components/pacificaReleaseConfirmation';
import {
  ensurePacificaCollateralInWallet,
  pendingPacificaWithdrawalBaseUnits,
  resumePacificaCollateralWithdrawalToWallet,
  type PacificaReleaseReceipt,
} from '@/integrations/perps/pacifica/pacificaWithdrawal';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import {
  prepareDirectWithdrawal,
  submitDirectWithdrawal,
  type DirectWithdrawalPlan,
} from '@/integrations/solana/directWithdrawal';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { showAppToast } from '@/storage/appToast';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

export function DirectWithdrawPanel({
  balances,
  onBalancesChanged,
  onPacificaRefresh,
  snapshot,
}: {
  readonly balances: WalletBalances | null;
  readonly onBalancesChanged: () => void | Promise<void>;
  readonly onPacificaRefresh: () => void | Promise<void>;
  readonly snapshot: PacificaPortfolioSnapshot | null;
}) {
  const config = readAppConfig();
  const embeddedWallet = useEmbeddedSolanaWallet();
  const session = useTradingSession();
  const [amount, setAmount] = useState('');
  const [choice, setChoice] = useState<Pick<WithdrawalOption, 'id' | 'source'> | null>(null);
  const [externalAddress, setExternalAddress] = useState('');
  const [mainPhase, setMainPhase] = useState<DirectWithdrawalPhase>('idle');
  const [tradingPhase, setTradingPhase] = useState<DirectWithdrawalPhase>('idle');
  const [pending, setPending] = useState<DirectWithdrawalPlan | null>(null);
  const [releaseReceipt, setReleaseReceipt] = useState<PacificaReleaseReceipt | null>(null);
  const controller = useRef<AbortController | null>(null);
  const submitInFlight = useRef(false);
  const tokens = useMemo(
    () => directWithdrawalOptions(balances, snapshot),
    [balances, snapshot],
  );
  // Keep the source bound once the user starts an intent, even if a refresh removes the token row.
  const selected = choice === null
    ? tokens[0] ?? null
    : tokens.find((token) => token.id === choice.id) ?? null;
  const source = choice?.source ?? selected?.source ?? 'main';
  const phase = source === 'main' ? mainPhase : tradingPhase;
  const setPhase = source === 'main' ? setMainPhase : setTradingPhase;
  const asset = selected?.asset ?? null;
  const pacificaRelease = selected?.pacificaRelease ?? null;
  const maxBaseUnits = selected === null ? null : spendableMaximum(selected);
  const amountHint = asset === null || maxBaseUnits === null
    ? undefined
    : [
        selected?.balanceLabel,
        `${formatTokenAmount(maxBaseUnits, asset.decimals)} ${asset.symbol} available`,
      ].filter(Boolean).join(' · ');
  const running = phase !== 'idle';
  const owner = source === 'main' ? session.mainWalletAddress : session.address;
  const feesFromReceiveAccount = source === 'trading' && asset?.kind === 'spl';
  const feePayer = feesFromReceiveAccount ? session.mainWalletAddress : owner;
  const balancesReady = balances?.mainWallet != null && balances.tradingWallet !== null && snapshot !== null;

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    if (phase === 'idle' && pending !== null) {
      setPending(null);
      setReleaseReceipt(null);
      setAmount('');
    }
  }, [pending, phase]);

  useDirectWithdrawalRecovery({
    onBalancesChanged,
    owner: session.mainWalletAddress,
    phase: mainPhase,
    rpcUrl: config.ok ? config.value.api.rpcUrl : null,
    setPhase: setMainPhase,
    signer: session.signer,
  });
  useDirectWithdrawalRecovery({
    onBalancesChanged,
    owner: session.address,
    phase: tradingPhase,
    rpcUrl: config.ok ? config.value.api.rpcUrl : null,
    setPhase: setTradingPhase,
    signer: session.signer,
  });

  const buildSolanaReview = async (input: {
    readonly amountBaseUnits: bigint;
    readonly destinationAddress: string;
    readonly releaseReceipt?: PacificaReleaseReceipt | null;
    readonly signal: AbortSignal;
  }) => {
    if (!config.ok || owner === null || feePayer === null || session.signer === null || asset === null) {
      throw new Error('Withdrawal services are still loading.');
    }
    const plan = await prepareDirectWithdrawal({
      amountBaseUnits: input.amountBaseUnits,
      decimals: asset.decimals,
      destinationAddress: input.destinationAddress,
      feePayerAddress: feePayer,
      kind: asset.kind,
      mint: asset.mint,
      owner,
      rpcUrl: config.value.api.rpcUrl,
      signal: input.signal,
      signer: session.signer,
      symbol: asset.symbol,
      ...(source === 'main'
        ? { transactionAuthorityPublicKey: new PublicKey(owner).toBytes() }
        : {}),
    });
    if (input.signal.aborted) return;
    review(plan, input.releaseReceipt ?? null);
  };

  const releasePacificaAndContinue = async (input: {
    readonly amountBaseUnits: bigint;
    readonly destinationAddress: string;
    readonly release: PacificaReleaseRequirement;
    readonly signal: AbortSignal;
  }) => {
    if (!config.ok || session.address === null || session.signer === null) return;
    setPhase('preparing');
    const withdrawalInput = {
      account: session.address,
      apiOrigin: config.value.perps.pacificaApiOrigin,
      mint: config.value.perps.usdcMint,
      rpcUrl: config.value.api.rpcUrl,
      signer: session.signer,
      signal: input.signal,
      withdrawalFeeBaseUnits: config.value.perps.pacificaWithdrawalFeeBaseUnits,
      wsOrigin: config.value.perps.pacificaWsOrigin,
    };
    try {
      const receipt = input.release.kind === 'resume'
        ? await resumePacificaCollateralWithdrawalToWallet(withdrawalInput)
        : await ensurePacificaCollateralInWallet(
            input.release.targetWalletBalanceBaseUnits,
            withdrawalInput,
          );
      if (input.signal.aborted) return;
      await Promise.all([
        onBalancesChanged(),
        onPacificaRefresh(),
      ]);
      await buildSolanaReview({
        amountBaseUnits: input.amountBaseUnits,
        destinationAddress: input.destinationAddress,
        releaseReceipt: receipt,
        signal: input.signal,
      });
    } catch (cause) {
      if (!input.signal.aborted) {
        setPhase('idle');
        onBalancesChanged();
        onPacificaRefresh();
        showAppToast({
          outcome: 'error',
          message: directErrorMessage(cause),
        });
      }
    }
  };

  const fillMaximumAmount = () => {
    if (selected === null || asset === null || maxBaseUnits === null) {
      showAppToast({ outcome: 'error', message: 'Select an available asset.' });
      return;
    }
    if (maxBaseUnits <= 0n) {
      showAppToast({ outcome: 'error', message: emptyBalanceMessage(asset) });
      return;
    }
    setChoice(selected);
    setAmount(formatTokenAmount(maxBaseUnits, asset.decimals));
    showAppToast({
      outcome: 'info',
      message: pacificaRelease === null
        ? maxAmountMessage({
            decimals: asset.decimals,
            kind: asset.kind,
            maxBaseUnits,
            symbol: asset.symbol,
          })
        : `Withdraw all ${formatTokenAmount(
            pacificaRelease.walletBaseUnits + pacificaRelease.grossBaseUnits,
            6,
          )}. Receive ${formatTokenAmount(maxBaseUnits, 6)} after withdrawal fee.`,
    });
  };

  const prepare = async () => {
    if (running) return;
    if (
      !config.ok ||
      session.status !== 'ready' ||
      owner === null ||
      feePayer === null ||
      session.signer === null ||
      selected === null ||
      asset === null ||
      maxBaseUnits === null
    ) {
      showAppToast({ outcome: 'error', message: 'Withdrawal details are unavailable. Try again.' });
      return;
    }
    let amountBaseUnits: bigint;
    try {
      amountBaseUnits = parseTokenAmount(amount, asset.decimals);
      if (amountBaseUnits <= 0n || amountBaseUnits > maxBaseUnits) throw new Error('out of range');
    } catch {
      showAppToast({
        outcome: 'error',
        message: maxBaseUnits <= 0n
          ? emptyBalanceMessage(asset)
          : `Enter up to ${formatTokenAmount(maxBaseUnits, asset.decimals)} ${asset.symbol}.`,
      });
      return;
    }

    let destinationAddress: string;
    try {
      destinationAddress = new PublicKey(externalAddress.trim()).toBase58();
    } catch {
      showAppToast({
        outcome: 'error',
        message: 'Enter a valid Solana address.',
      });
      return;
    }

    const tradingWalletUsdc = source === 'trading' && asset.kind === 'spl' &&
      asset.mint === config.value.perps.usdcMint;

    controller.current?.abort();
    setChoice(selected);
    setReleaseReceipt(null);
    const abort = new AbortController();
    controller.current = abort;
    setPhase('preparing');
    try {
      const pending = await reconcilePendingTradeAction({
        owner,
        provider: 'wallet-withdrawal',
        rpcUrl: config.value.api.rpcUrl,
        signal: abort.signal,
        signer: session.signer,
      });
      if (pending === 'pending') {
        setPhase('pending');
        showAppToast({ outcome: 'info', message: 'A signed withdrawal is still settling.' });
        return;
      }
      if (pending === 'confirmed') {
        setPhase('idle');
        onBalancesChanged();
        showAppToast({ outcome: 'success', message: 'Previous withdrawal confirmed.' });
        return;
      }

      if (tradingWalletUsdc && session.address !== null) {
        const pendingProviderAmount = await pendingPacificaWithdrawalBaseUnits(session.address);
        const release = pacificaReleaseRequirement({
          feeBaseUnits: config.value.perps.pacificaWithdrawalFeeBaseUnits,
          pendingBaseUnits: pendingProviderAmount,
          targetWalletBalanceBaseUnits: amountBaseUnits,
          walletBaseUnits: walletAssetBalance(balances?.tradingWallet, selected),
        });
        if (release !== null) {
          setPhase('reviewing');
          showPacificaReleaseConfirmation({
            feeBaseUnits: config.value.perps.pacificaWithdrawalFeeBaseUnits,
            release,
            onCancel: () => {
              abort.abort();
              setPhase('idle');
            },
            onConfirm: () => void releasePacificaAndContinue({
              amountBaseUnits,
              destinationAddress,
              release,
              signal: abort.signal,
            }),
          });
          return;
        }
      }

      await buildSolanaReview({
        amountBaseUnits,
        destinationAddress,
        signal: abort.signal,
      });
    } catch (cause) {
      if (!abort.signal.aborted) {
        setPhase('idle');
        onBalancesChanged();
        showAppToast({ outcome: 'error', message: directErrorMessage(cause) });
      }
    }
  };

  const review = (
    plan: DirectWithdrawalPlan,
    receipt: PacificaReleaseReceipt | null,
  ) => {
    setReleaseReceipt(receipt);
    setPhase('reviewing');
    setPending(plan);
  };

  const cancelReview = () => {
    controller.current?.abort();
    setPending(null);
    setReleaseReceipt(null);
    setPhase('idle');
  };

  const submit = async (plan: DirectWithdrawalPlan) => {
    if (!config.ok || session.signer === null || submitInFlight.current) return;
    if (
      plan.owner !== owner ||
      session.status !== 'ready' ||
      (plan.feePayer !== plan.owner && plan.feePayer !== session.mainWalletAddress)
    ) {
      cancelReview();
      showAppToast({ outcome: 'error', message: 'Account changed. Review the withdrawal again.' });
      return;
    }
    // Lock the slider before awaiting either signer.
    submitInFlight.current = true;
    const notificationScope = captureInAppNotificationScope();
    setPhase('submitting');
    try {
      const transactionAuthority = source === 'main'
        ? await publicTransactionAuthority(plan.owner, embeddedWallet)
        : undefined;
      const feePayerAuthority = plan.feePayer === plan.owner
        ? undefined
        : await publicFeePayerAuthority(plan.feePayer, plan.owner, embeddedWallet);
      const result = await submitDirectWithdrawal({
        plan,
        rpcUrl: config.value.api.rpcUrl,
        signer: session.signer,
        ...(transactionAuthority === undefined ? {} : { transactionAuthority }),
        ...(feePayerAuthority === undefined ? {} : { feePayerAuthority }),
      });
      if (result.status === 'confirmed') {
        setPending(null);
        setReleaseReceipt(null);
        onBalancesChanged();
        setAmount('');
        setPhase('idle');
        publishInAppNotification({
          correlations: [{ namespace: 'solana-transaction', value: result.signature }],
          kind: 'withdrawal', outcome: 'success', title: 'Direct withdrawal confirmed',
          scopeToken: notificationScope,
          status: 'settled',
          message: `${formatTokenAmount(plan.amountBaseUnits, plan.decimals)} ${plan.symbol} reached ${shortAddress(plan.destinationAddress)}.`,
        });
      } else {
        setPhase('pending');
        publishInAppNotification({
          correlations: [{ namespace: 'solana-transaction', value: result.signature }],
          kind: 'withdrawal', outcome: 'info', title: 'Direct withdrawal submitted',
          scopeToken: notificationScope,
          status: 'submitted',
          message: 'Confirming on Solana. Balances refresh once settled.',
        });
      }
    } catch (cause) {
      setPhase('reviewing');
      onBalancesChanged();
      publishInAppNotification({
        kind: 'withdrawal', outcome: 'error', title: 'Direct withdrawal failed',
        scopeToken: notificationScope,
        message: directErrorMessage(cause),
      });
    } finally {
      submitInFlight.current = false;
    }
  };

  if (pending !== null) {
    return (
      <WithdrawReviewStep
        confirming={phase === 'submitting' || phase === 'pending'}
        headline={`${formatTokenAmount(pending.amountBaseUnits, pending.decimals)} ${pending.symbol}`}
        note={DIRECT_REVIEW_NOTE}
        onBack={cancelReview}
        onConfirm={() => void submit(pending)}
        rows={directReviewRows(pending, releaseReceipt)}
        slideLabel="Slide to withdraw"
        title="Review withdrawal"
        workingLabel="Withdrawing"
      />
    );
  }

  return (
    <View style={withdrawSheetStyles.stack}>
      <Text accessibilityRole="header" style={withdrawSheetStyles.title}>Withdraw</Text>
      {running ? null : (
        <PacificaPendingReleaseCard
          onBalancesChanged={onBalancesChanged}
          onPacificaRefresh={onPacificaRefresh}
        />
      )}
      {mainPhase === 'pending' || tradingPhase === 'pending' ? (
        <Text accessibilityLiveRegion="polite" style={withdrawSheetStyles.note}>
          A withdrawal is confirming on Solana.
        </Text>
      ) : null}
      {tokens.length === 0 && !running ? (
        <Text style={withdrawSheetStyles.note}>
          {balancesReady ? 'No assets available to withdraw.' : 'Checking available funds…'}
        </Text>
      ) : (
        <DirectWithdrawForm
          amount={amount}
          {...(amountHint === undefined ? {} : { amountHint })}
          disabled={asset === null}
          externalAddress={externalAddress}
          maxDisabled={maxBaseUnits === null || maxBaseUnits <= 0n}
          onAmountChange={(value) => {
            if (choice === null && selected !== null) setChoice(selected);
            setAmount(value);
            setReleaseReceipt(null);
          }}
          onExternalAddress={setExternalAddress}
          onMax={fillMaximumAmount}
          onReview={() => void prepare()}
          onTokenChange={(id) => {
            if (running && phase !== 'pending') return;
            const token = tokens.find((item) => item.id === id);
            if (token === undefined) return;
            setChoice(token);
            setAmount('');
            setReleaseReceipt(null);
          }}
          phase={phase}
          running={running}
          selectedId={selected?.id ?? ''}
          symbol={asset?.symbol ?? 'Token'}
          tokens={tokens}
        />
      )}
    </View>
  );
}
