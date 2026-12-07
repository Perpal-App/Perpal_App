import { useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { PublicKey } from '@solana/web3.js';

import { readAppConfig } from '@/config/appConfig';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { sharedWalletData } from '@/features/account/hooks/walletBalanceCache';
import { sentToast, shortBalance, toastAmount } from '@/features/portfolio/components/cardForm/amountEntry';
import { DirectWithdrawForm } from '@/features/portfolio/components/DirectWithdrawForm';
import { PhoenixPendingReleaseCard } from '@/features/portfolio/components/PhoenixPendingReleaseCard';
import {
  formatTokenAmount,
  parseTokenAmount,
} from '@/features/portfolio/components/withdrawalAssets';
import {
  directErrorMessage,
  directReviewRows,
  estimatedUsd,
  directWithdrawalOptions,
  emptyBalanceMessage,
  preparePhoenixReleaseRequirement,
  publicFeePayerAuthority,
  publicTransactionAuthority,
  shortAddress,
  walletAssetBalance,
  type PhoenixReleaseRequirement,
  type WithdrawalOption,
} from '@/features/portfolio/components/directWithdrawPanelSupport';
import { withdrawSheetStyles } from '@/features/portfolio/components/withdrawSheetStyles';
import { WithdrawReviewStep } from '@/features/portfolio/components/WithdrawReviewStep';
import {
  useDirectWithdrawalRecovery,
  type DirectWithdrawalPhase,
} from '@/features/portfolio/hooks/useDirectWithdrawalRecovery';
import { usePhoenixWithdrawalFee } from '@/features/portfolio/hooks/usePhoenixWithdrawalFee';
import { useWithdrawalAmount } from '@/features/portfolio/hooks/useWithdrawalAmount';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { showPhoenixReleaseConfirmation } from '@/features/portfolio/components/phoenixReleaseConfirmation';
import {
  ensurePhoenixCollateralInWallet,
  resumePhoenixCollateralWithdrawalToWallet,
  type PhoenixReleaseReceipt,
} from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import {
  prepareDirectWithdrawal,
  submitDirectWithdrawal,
  type DirectWithdrawalPlan,
} from '@/integrations/solana/directWithdrawal';
import { directWithdrawalRecipient } from '@/integrations/solana/directWithdrawalRecipient';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { openActionCard } from '@/storage/actionCard';
import { showAppToast } from '@/storage/appToast';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

export function DirectWithdrawPanel({
  balances,
  initialTrading = false,
  onBalancesChanged,
  onPhoenixRefresh,
  snapshot,
}: {
  readonly balances: WalletBalances | null;
  readonly initialTrading?: boolean;
  readonly onBalancesChanged: () => void | Promise<void>;
  readonly onPhoenixRefresh: () => void | Promise<void>;
  readonly snapshot: PhoenixPortfolioSnapshot | null;
}) {
  const config = readAppConfig();
  const embeddedWallet = useEmbeddedSolanaWallet();
  const session = useTradingSession();
  const [choice, setChoice] = useState<Pick<WithdrawalOption, 'id' | 'source'> | null>(null);
  const [externalAddress, setExternalAddress] = useState('');
  const [mainPhase, setMainPhase] = useState<DirectWithdrawalPhase>('idle');
  const [tradingPhase, setTradingPhase] = useState<DirectWithdrawalPhase>('idle');
  const [pending, setPending] = useState<DirectWithdrawalPlan | null>(null);
  const [draft, setDraft] = useState<{ headline: string; recipient: string; blocker: string | null } | null>(null);
  const [releaseReceipt, setReleaseReceipt] = useState<PhoenixReleaseReceipt | null>(null);
  const controller = useRef<AbortController | null>(null);
  const submitInFlight = useRef(false);
  const fee = usePhoenixWithdrawalFee(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    config.ok ? config.value.api.rpcUrl : '',
    session.signer,
    snapshot?.initialized === true && snapshot.availableToWithdraw !== '0',
  );
  const tokens = useMemo(
    () => directWithdrawalOptions(balances, snapshot, fee.feeBaseUnits).filter((token) => !initialTrading || token.source === 'trading'),
    [balances, snapshot, fee.feeBaseUnits, initialTrading],
  );
  // Keep the source bound once the user starts an intent, even if a refresh removes the token row.
  const selected = choice === null
    ? tokens[0] ?? null
    : tokens.find((token) => token.id === choice.id) ?? null;
  const source = choice?.source ?? selected?.source ?? 'main';
  const phase = source === 'main' ? mainPhase : tradingPhase;
  const setPhase = source === 'main' ? setMainPhase : setTradingPhase;
  const asset = selected?.asset ?? null;
  const phoenixRelease = selected?.phoenixRelease ?? null;
  const maxBaseUnits = selected?.baseUnits ?? null;
  const available = asset === null || maxBaseUnits === null
    ? null
    : `${selected?.phoenixRelease !== undefined ? 'After fee' : selected?.balanceLabel ?? 'Balance'} ${shortBalance(maxBaseUnits, asset.decimals)} ${asset.symbol}`;
  const owner = source === 'main' ? session.mainWalletAddress : session.address;
  const { amount, nativeMaximum, checkingMaximum, fillMaximum, setAmount } = useWithdrawalAmount(
    owner, config.ok ? config.value.api.rpcUrl : null, session.signer,
  );
  const running = draft !== null || phase !== 'idle' || checkingMaximum;
  const feesFromReceiveAccount = source === 'trading' && asset?.kind === 'spl';
  const feePayer = feesFromReceiveAccount ? session.mainWalletAddress : owner;
  const balancesReady = balances?.mainWallet != null && balances.tradingWallet !== null && snapshot !== null;
  // Still waiting on balances or the fee: show the form with a placeholder, not a waiting message.
  const loadingAssets = tokens.length === 0 && !fee.feeUnavailable && !(balancesReady && !fee.loadingFee);
  const emptyAction = !initialTrading && tokens.length === 0 && !running && !loadingAssets
    ? fee.feeUnavailable
      ? { label: 'Try again', onPress: () => void fee.refresh(new AbortController().signal).catch(() => undefined) }
      : { label: 'Add funds', onPress: () => openActionCard('receive') }
    : null;

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    if (phase === 'idle' && pending !== null) {
      setPending(null);
      setDraft(null);
      setReleaseReceipt(null);
      setAmount('');
    }
  }, [pending, phase, setAmount]);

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

  const blockReview = (blocker: string) => {
    setDraft((current) => current === null ? null : { ...current, blocker });
    setPhase('reviewing');
  };

  const buildSolanaReview = async (input: {
    readonly amountBaseUnits: bigint | 'max';
    readonly destinationAddress: string;
    readonly releaseReceipt?: PhoenixReleaseReceipt | null;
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
    if (input.amountBaseUnits === 'max') setAmount(formatTokenAmount(plan.amountBaseUnits, plan.decimals), true);
    setReleaseReceipt(input.releaseReceipt ?? null);
    setPhase('reviewing');
    setPending(plan);
  };

  const releasePhoenixAndContinue = async (input: {
    readonly amountBaseUnits: bigint;
    readonly destinationAddress: string;
    readonly release: PhoenixReleaseRequirement;
    readonly signal: AbortSignal;
  }) => {
    if (input.signal.aborted) return;
    if (!config.ok || session.address === null || session.mainWalletAddress === null || session.signer === null) {
      blockReview('Wallet unavailable.');
      return;
    }
    setPhase('submitting');
    const withdrawalInput = {
      account: session.address,
      apiOrigin: config.value.perps.phoenixApiOrigin,
      mint: config.value.perps.usdcMint,
      rpcUrl: config.value.api.rpcUrl,
      signer: session.signer,
      signal: input.signal,
      feePayer: session.mainWalletAddress,
      publicSigner: session.feePayerSigner,
    };
    try {
      const receipt = input.release.kind === 'resume'
        ? await resumePhoenixCollateralWithdrawalToWallet(withdrawalInput)
        : await ensurePhoenixCollateralInWallet(
            input.release.targetWalletBalanceBaseUnits,
            {
              ...withdrawalInput,
              reviewedGross: input.release.amountBaseUnits,
              reviewedFeeBaseUnits: input.release.feeBaseUnits,
            },
          );
      if (input.signal.aborted) return;
      await Promise.all([
        onBalancesChanged(),
        onPhoenixRefresh(),
      ]);
      await buildSolanaReview({
        amountBaseUnits: input.amountBaseUnits,
        destinationAddress: input.destinationAddress,
        releaseReceipt: receipt,
        signal: input.signal,
      });
    } catch (cause) {
      if (!input.signal.aborted) {
        blockReview(directErrorMessage(cause));
        onBalancesChanged();
        onPhoenixRefresh();
      }
    }
  };

  const fillMaximumAmount = () => {
    if (selected === null || running) return;
    setChoice(selected);
    void fillMaximum(selected);
  };

  const prepare = async () => {
    if (running || selected === null) return;
    if (
      !config.ok ||
      session.status !== 'ready' ||
      owner === null ||
      feePayer === null ||
      session.signer === null ||
      asset === null ||
      maxBaseUnits === null
    ) {
      showAppToast({ outcome: 'error', message: 'Wallet unavailable.' });
      return;
    }
    const recipient = externalAddress.trim() || (source === 'trading' ? session.mainWalletAddress : null);
    let destinationAddress: string;
    try {
      destinationAddress = directWithdrawalRecipient(new PublicKey(owner), recipient ?? '').toBase58();
    } catch (cause) {
      showAppToast({ outcome: 'error', message: directErrorMessage(cause) });
      return;
    }

    Keyboard.dismiss();
    setChoice(selected);
    setDraft({ headline: `${amount || '0'} ${selected.asset.symbol}`, recipient: destinationAddress, blocker: null });
    let amountBaseUnits: bigint | 'max';
    try {
      amountBaseUnits = asset.kind === 'native' && nativeMaximum
        ? 'max' : parseTokenAmount(amount, asset.decimals);
    } catch {
      blockReview('Enter a valid amount.');
      return;
    }
    if (amountBaseUnits !== 'max' && amountBaseUnits <= 0n) {
      blockReview('Enter an amount above zero.');
      return;
    }
    if (amountBaseUnits !== 'max' && amountBaseUnits > maxBaseUnits) {
      blockReview(maxBaseUnits <= 0n ? emptyBalanceMessage(asset) : `Not enough ${asset.symbol}.`);
      return;
    }

    const tradingWalletUsdc = source === 'trading' && asset.kind === 'spl' &&
      asset.mint === config.value.perps.usdcMint;

    controller.current?.abort();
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
        return;
      }
      if (pending === 'confirmed') {
        blockReview('Balance changed. Review again.');
        onBalancesChanged();
        return;
      }

      if (tradingWalletUsdc && session.address !== null && amountBaseUnits !== 'max') {
        const release = await preparePhoenixReleaseRequirement({
          account: session.address,
          grossAvailableBaseUnits: phoenixRelease?.grossBaseUnits ?? 0n,
          targetWalletBalanceBaseUnits: amountBaseUnits,
          walletBaseUnits: walletAssetBalance(balances?.tradingWallet, selected),
          fetchTerms: () => fee.refresh(abort.signal),
        });
        if (abort.signal.aborted) return;
        if (release !== null) {
          setPhase('reviewing');
          showPhoenixReleaseConfirmation({
            release,
            onCancel: cancelReview,
            onConfirm: () => void releasePhoenixAndContinue({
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
        blockReview(directErrorMessage(cause));
        onBalancesChanged();
      }
    }
  };

  const cancelReview = () => {
    controller.current?.abort();
    setDraft(null);
    setPending(null);
    setReleaseReceipt(null);
    setPhase('idle');
  };

  const submit = async (plan: DirectWithdrawalPlan) => {
    if (draft === null || draft.blocker !== null || phase !== 'reviewing' || submitInFlight.current) return;
    if (
      !config.ok || session.signer === null ||
      plan.owner !== owner ||
      session.status !== 'ready' ||
      (plan.feePayer !== plan.owner && plan.feePayer !== session.mainWalletAddress)
    ) {
      blockReview('Wallet changed. Reopen Send.');
      return;
    }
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
        setDraft(null);
        setReleaseReceipt(null);
        onBalancesChanged();
        setAmount('');
        setPhase('idle');
        publishInAppNotification({
          correlations: [{ namespace: 'solana-transaction', value: result.signature }],
          kind: 'withdrawal', outcome: 'success', title: 'Direct withdrawal confirmed',
          amount: `${formatTokenAmount(plan.amountBaseUnits, plan.decimals)} ${plan.symbol}`, tokens: [plan.symbol],
          scopeToken: notificationScope,
          status: 'settled',
          message: `${formatTokenAmount(plan.amountBaseUnits, plan.decimals)} ${plan.symbol} reached ${shortAddress(plan.destinationAddress)}.`,
          toast: sentToast(plan.amountBaseUnits, plan.decimals, plan.symbol, plan.destinationAddress),
        });
      } else {
        setPhase('pending');
        publishInAppNotification({
          correlations: [{ namespace: 'solana-transaction', value: result.signature }],
          kind: 'withdrawal', outcome: 'info', title: 'Direct withdrawal submitted',
          amount: `${formatTokenAmount(plan.amountBaseUnits, plan.decimals)} ${plan.symbol}`, tokens: [plan.symbol],
          scopeToken: notificationScope,
          status: 'submitted',
          message: 'Confirming on Solana. Balances refresh once settled.',
          toast: `Sending ${toastAmount(plan.amountBaseUnits, plan.decimals)} ${plan.symbol}`,
        });
      }
    } catch (cause) {
      const message = directErrorMessage(cause);
      blockReview(message);
      onBalancesChanged();
      publishInAppNotification({
        kind: 'withdrawal', outcome: 'error', title: 'Direct withdrawal failed',
        scopeToken: notificationScope,
        message,
      });
    } finally {
      submitInFlight.current = false;
    }
  };

  if (draft !== null) {
    const blocker = draft.blocker ?? (pending !== null ? null
      : phase === 'pending' ? 'Send still confirming' : phase === 'idle' ? 'Review again' : 'Checking fees…');
    return (
      <WithdrawReviewStep
        blocker={blocker}
        confirmLabel={initialTrading && externalAddress.trim() === '' ? 'Return to wallet' : 'Send'}
        confirming={phase === 'submitting' || (pending !== null && phase === 'pending')}
        headline={pending === null ? draft.headline : `${formatTokenAmount(pending.amountBaseUnits, pending.decimals)} ${pending.symbol}`}
        icon="withdraw"
        logoUrl={balances?.tokenMetadata.get(pending?.mint ?? selected?.asset.mint ?? '')?.imageUrl ?? null}
        onBack={cancelReview}
        onConfirm={() => { if (pending !== null) void submit(pending); }}
        recipient={pending?.destinationAddress ?? draft.recipient}
        rows={pending === null ? [] : directReviewRows(pending, releaseReceipt)}
        subline={pending === null ? null : estimatedUsd(pending, sharedWalletData.pricing)}
        title="Review"
      />
    );
  }

  return (
    <View style={withdrawSheetStyles.stack}>
      {running ? null : (
        <PhoenixPendingReleaseCard
          onBalancesChanged={onBalancesChanged}
          onPhoenixRefresh={onPhoenixRefresh}
        />
      )}
      {mainPhase === 'pending' || tradingPhase === 'pending' ? (
        <Text accessibilityLiveRegion="polite" style={withdrawSheetStyles.note}>
          A withdrawal is confirming on Solana.
        </Text>
      ) : null}
      {/* Nothing to send keeps the form in place (the card holds its shape); its action is the next step. */}
      <DirectWithdrawForm
        action={emptyAction}
        amount={amount}
        available={emptyAction === null ? available : fee.feeUnavailable ? 'Fee unavailable' : 'Nothing to send yet'}
        disabled={asset === null}
        externalAddress={externalAddress}
        addressPlaceholder={source === 'trading' ? 'Your Perpal wallet' : 'Solana address'}
        maxDisabled={maxBaseUnits === null || maxBaseUnits <= 0n}
        metadata={balances?.tokenMetadata ?? null}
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
        phase={checkingMaximum ? 'preparing' : phase}
        running={running}
        selectedId={selected?.id ?? ''}
        symbol={asset?.symbol ?? 'Token'}
        tokens={tokens}
      />
    </View>
  );
}
