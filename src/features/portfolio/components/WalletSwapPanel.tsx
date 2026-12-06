import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { useActionCardLock } from '@/components/ui/ActionCard';
import { NATIVE_MINT } from '@solana/spl-token';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { RollingText } from '@/components/motion/RollingText';
import { readAppConfig } from '@/config/appConfig';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { BuyExitCheck, SWAP_CHECK_LAYOUT } from '@/features/portfolio/components/BuyExitCheck';
import { quotedRateText } from '@/features/portfolio/components/swapCheckRows';
import { AmountField } from '@/features/portfolio/components/cardForm/AmountField';
import { shortBalance } from '@/features/portfolio/components/cardForm/amountEntry';
import { CardField } from '@/features/portfolio/components/cardForm/CardField';
import { SwapTokenPicker, SwapTokenSelector } from '@/features/portfolio/components/SwapTokenSelector';
import { WalletSwapReviewStep } from '@/features/portfolio/components/WalletSwapConfirmationDialog';
import { useSwapTokenContext, useSwapTokenHistory } from '@/features/portfolio/hooks/useSwapTokenContext';
import { useWalletSwapQuote, useWalletSwapQuoteState } from '@/features/portfolio/hooks/useWalletSwapQuote';
import { useWalletSwapRecovery } from '@/features/portfolio/hooks/useWalletSwapRecovery';
import {
  formatSol,
  formatSwapAmount,
  maxConfirmationNotice,
  optionalSol,
  parseSwapInput,
} from '@/features/portfolio/components/walletSwapPresentation';
import {
  createPrivyVersionedTransactionAuthority,
  isPrivyWalletAddress,
} from '@/integrations/privy/privySolanaTransactionAuthority';
import {
  prepareMaximumWalletStablecoinSwap,
  prepareWalletStablecoinSwap,
  submitWalletStablecoinSwap,
  WALLET_SWAP_PLAN_TTL_MS,
  type WalletStablecoinSwapPlan,
} from '@/integrations/solana/walletStablecoinSwap';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { toastReason } from '@/storage/appToast';
import { colors, interfaceType, spacing, typography } from '@/theme/tokens';
import { isSwapTokenDecimals, type SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

export function WalletSwapPanel({
  balances,
  onBalancesChanged,
}: {
  readonly balances: WalletBalances | null;
  readonly onBalancesChanged: () => void;
}) {
  const config = readAppConfig();
  const embeddedWallet = useEmbeddedSolanaWallet();
  const session = useTradingSession();
  const [pickerSide, setPickerSide] = useState<'from' | 'to'>('from');
  const [pickerOpen, setPickerOpen] = useState(false);
  const closePicker = useCallback(() => setPickerOpen(false), []);
  const [pair, setPair] = useState<{ from: SwapToken; to: SwapToken } | null>(null);
  const usdcMint = config.ok ? config.value.perps.usdcMint : '';
  const usdtMint = config.ok ? config.value.perps.usdtMint : '';
  const origin = config.ok ? config.value.api.origin : null;
  const solMint = NATIVE_MINT.toBase58();
  const metadata = balances?.tokenMetadata;
  const sol: SwapToken = { mint: solMint, symbol: 'SOL', decimals: 9, imageUrl: metadata?.get(solMint)?.imageUrl ?? null };
  const usdc: SwapToken = { mint: usdcMint, symbol: 'USDC', decimals: 6, imageUrl: metadata?.get(usdcMint)?.imageUrl ?? null };
  const { from, to } = pair ?? { from: usdc, to: sol };
  const [amount, setAmount] = useState('');
  const [amountMode, setAmountMode] = useState<'exact' | 'max'>('exact');
  const [plan, setPlan] = useState<WalletStablecoinSwapPlan | null>(null);
  const [confirmationVisible, setConfirmationVisible] = useState(false);
  const [swapError, setSwapError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'submitting'>('idle');
  const prepareAbort = useRef<AbortController | null>(null);
  const submitInFlight = useRef(false);
  const owner = session.mainWalletAddress;
  const lastReviewOwner = useRef(owner);
  const rpcUrl = config.ok ? config.value.api.rpcUrl : null;
  const mainWallet = balances?.mainWallet;
  const walletBalance = mainWallet?.ownerAddress === owner ? mainWallet : null;
  const tokens = new Map([sol, usdc, from, to].map((token) => [token.mint, token]));
  const holdings = new Map(walletBalance?.holdings.map((holding) => [holding.mint, holding]));
  for (const holding of holdings.values()) {
    if (tokens.has(holding.mint) || !isSwapTokenDecimals(holding.decimals)) continue;
    const details = metadata?.get(holding.mint);
    tokens.set(holding.mint, {
      mint: holding.mint, decimals: holding.decimals, imageUrl: details?.imageUrl ?? null,
      symbol: details?.symbol ?? holding.mint.slice(0, 6),
    });
  }
  const balanceOf = (token: SwapToken) => walletBalance === null ? null
    : token.mint === solMint ? walletBalance.solLamports
      : token.mint === usdcMint ? walletBalance.usdcBaseUnits : holdings.get(token.mint)?.baseUnits ?? 0n;
  const sourceBalance = balanceOf(from);
  const enteredBaseUnits = parseSwapInput(amount, from);
  const forward = useWalletSwapQuoteState(origin, from.mint, to.mint, enteredBaseUnits, session.signer);
  const estimate = forward.value;
  const quoteHeld = estimate === 'loading' || forward.refreshing;
  const receiveAmount = typeof estimate === 'bigint' ? estimate : null;
  const reviewedPlan = plan?.owner === owner ? plan : null;
  const quoteExpired = reviewedPlan !== null && reviewedPlan.expiresAtMs <= Date.now();
  const fromMarket = useSwapTokenContext(origin, from.mint);
  const toMarket = useSwapTokenContext(origin, to.mint);
  const historyToken = to.mint === usdcMint || to.mint === usdtMint ? from : to;
  const history = useSwapTokenHistory(origin, historyToken.mint, solMint);
  const expectedReceive = reviewedPlan?.swap.expectedOutputBaseUnits ?? receiveAmount;
  const currentReceive = quoteExpired ? null : expectedReceive;
  const exit = useWalletSwapQuote(origin, to.mint, from.mint, currentReceive, session.signer);
  const advisory = (
    <BuyExitCheck
      amount={reviewedPlan?.amountBaseUnits ?? (enteredBaseUnits !== null && enteredBaseUnits > 0n ? enteredBaseUnits : null)}
      exit={typeof exit === 'bigint' ? exit : null}
      from={from}
      fromMarket={fromMarket}
      history={history}
      historySymbol={historyToken.symbol}
      receive={currentReceive}
      refreshAtMs={reviewedPlan === null ? forward.expiresAtMs : null}
      refreshing={reviewedPlan === null && forward.refreshing}
      quotePending={reviewedPlan === null && estimate === 'loading'}
      exitPending={exit === 'loading'}
      sourceBalance={reviewedPlan?.sourceBalanceBaseUnits ?? sourceBalance}
      to={to}
      toMarket={toMarket}
      usdcMint={usdcMint}
      usdtMint={usdtMint}
    />
  );
  const amountExceedsBalance = sourceBalance !== null &&
    enteredBaseUnits !== null && enteredBaseUnits > sourceBalance;
  const recovery = useWalletSwapRecovery({
    onBalancesChanged,
    owner,
    rpcUrl,
    signer: session.signer,
  });
  // Older builds could leave a signed swap pending under the trading address.
  useWalletSwapRecovery({
    onBalancesChanged,
    owner: session.address === owner ? null : session.address,
    rpcUrl,
    signer: session.signer,
  });
  const controlsLocked = confirmationVisible || phase !== 'idle' || recovery.blocked;
  const swapBlocker = swapError ?? (phase === 'preparing' ? (reviewedPlan === null ? 'Checking fees…' : 'Updating quote…')
    : recovery.blocked ? 'Swap still confirming' : plan === null ? 'Swap unavailable'
      : plan.owner !== owner ? 'Wallet changed' : quoteExpired ? 'Updating quote…' : null);
  // Signing cannot be walked away from: the card stays put until the submission settles.
  useActionCardLock(phase === 'submitting');

  const invalidate = useCallback((resetAmountMode = true) => {
    prepareAbort.current?.abort();
    setConfirmationVisible(false);
    setPlan(null);
    setSwapError(null);
    if (resetAmountMode) setAmountMode('exact');
    setPhase('idle');
  }, []);

  useEffect(() => () => prepareAbort.current?.abort(), []);
  useEffect(() => {
    if (lastReviewOwner.current === owner) return;
    lastReviewOwner.current = owner;
    if (!submitInFlight.current) invalidate(false);
  }, [invalidate, owner]);

  const refreshReview = useEffectEvent((expiring: WalletStablecoinSwapPlan) => {
    if (!confirmationVisible || phase !== 'idle' || reviewedPlan !== expiring || swapError !== null ||
      submitInFlight.current || recovery.isBlocked()) return;
    void preparePlan(expiring);
  });

  useEffect(() => {
    if (!confirmationVisible || reviewedPlan === null || phase !== 'idle' || swapError !== null || recovery.blocked) return;
    const timer = setTimeout(
      () => refreshReview(reviewedPlan),
      Math.max(0, reviewedPlan.expiresAtMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [confirmationVisible, phase, recovery.blocked, reviewedPlan, swapError]);

  const selectToken = (side: 'from' | 'to', token: SwapToken) => {
    if (token.mint === (side === 'from' ? from : to).mint) return;
    invalidate();
    setPair(side === 'from'
      ? { from: token, to: token.mint === to.mint ? from : to }
      : { from: token.mint === from.mint ? to : from, to: token });
    setAmount('');
  };

  const fillMaximum = () => {
    if (controlsLocked || sourceBalance === null || sourceBalance <= 0n) return;
    invalidate();
    setAmount(formatSwapAmount(sourceBalance, from));
    setAmountMode('max');
  };

  const openReview = async () => {
    // Re-checked here as well as on the button: a tap can land in the frame the quote expires.
    if (controlsLocked || quoteHeld || enteredBaseUnits === null || enteredBaseUnits <= 0n ||
      (forward.expiresAtMs !== null && forward.expiresAtMs <= Date.now())) return;
    Keyboard.dismiss();
    setConfirmationVisible(true);
    setSwapError(null);
    if (!config.ok || owner === null || session.signer === null) {
      setSwapError('Wallet unavailable');
      return;
    }
    if (amountMode === 'exact' && amountExceedsBalance) {
      setSwapError(`Not enough ${from.symbol}`);
      return;
    }
    await preparePlan(null);
  };

  /** Prepares the plan the review signs; again on its own whenever the reviewed quote expires. */
  const preparePlan = async (previous: WalletStablecoinSwapPlan | null) => {
    if (!config.ok || owner === null || session.signer === null || enteredBaseUnits === null || enteredBaseUnits <= 0n) return;
    prepareAbort.current?.abort();
    const controller = new AbortController();
    prepareAbort.current = controller;
    setPhase('preparing');
    if (previous === null) setPlan(null);
    try {
      const preparation = {
        from,
        to,
        owner,
        requestSigner: session.signer,
        rpcUrl: config.value.api.rpcUrl,
        signal: controller.signal,
        swapBuildUrl: config.value.api.swapBuildUrl,
      } as const;
      const next = (previous?.amountMode ?? amountMode) === 'max'
        ? await prepareMaximumWalletStablecoinSwap(preparation)
        : await prepareWalletStablecoinSwap({ ...preparation, amountBaseUnits: previous?.amountBaseUnits ?? enteredBaseUnits });
      if (!controller.signal.aborted) setPlan(next);
    } catch (cause) {
      if (!controller.signal.aborted) {
        logSwapFailure('preparation', cause);
        setPlan(null);
        setSwapError(userMessage(cause));
      }
    } finally {
      if (!controller.signal.aborted) setPhase('idle');
    }
  };

  const submit = async (confirmedPlan: WalletStablecoinSwapPlan) => {
    if (submitInFlight.current || swapBlocker !== null || confirmedPlan !== reviewedPlan ||
      confirmedPlan.expiresAtMs <= Date.now()) return;
    if (recovery.isBlocked()) {
      setSwapError('Swap still confirming');
      return;
    }
    const notificationScope = captureInAppNotificationScope();
    if (!config.ok || session.signer === null) {
      setSwapError('Wallet unavailable');
      return;
    }
    submitInFlight.current = true;
    setPhase('submitting');
    try {
      const transactionAuthority = await publicTransactionAuthority(confirmedPlan.owner, embeddedWallet);
      const result = await submitWalletStablecoinSwap({
        plan: confirmedPlan,
        requestSigner: session.signer,
        rpcUrl: config.value.api.rpcUrl,
        transactionAuthority,
      });
      const confirmed = result.status === 'confirmed';
      setPhase('idle');
      if (!confirmed) recovery.resume();
      setConfirmationVisible(false);
      setPlan(null);
      setAmount('');
      setAmountMode('exact');
      onBalancesChanged();
      publishInAppNotification({
        correlations: [{ namespace: 'solana-transaction', value: result.signature }],
        kind: 'wallet',
        outcome: confirmed ? 'success' : 'info',
        scopeToken: notificationScope,
        status: confirmed ? 'settled' : 'submitted',
        title: confirmed ? 'Swap complete' : 'Swap submitted',
        toast: `${confirmed ? 'Swapped to' : 'Swapping to'} ${confirmedPlan.to.symbol}`,
        message: `${formatSwapAmount(confirmedPlan.amountBaseUnits, confirmedPlan.from)} ${confirmedPlan.from.symbol} → ${confirmedPlan.to.symbol}.`,
      });
    } catch (cause) {
      logSwapFailure('submission', cause);
      setPhase('idle');
      setSwapError(userMessage(cause));
      recovery.resume();
    } finally {
      submitInFlight.current = false;
    }
  };

  const tokenSelector = (side: 'from' | 'to', selected: SwapToken) => {
    const market = side === 'from' ? fromMarket : toMarket;
    return (
      <SwapTokenSelector
        disabled={controlsLocked}
        label={side === 'from' ? 'Select token to pay' : 'Select token to receive'}
        onOpen={() => { setPickerSide(side); setPickerOpen(true); }}
        selected={market === null || market.imageUrl === null
          ? selected : { ...selected, imageUrl: market.imageUrl }}
      />
    );
  };
  // The review takes the form's place in the same card (no pop-up); Back returns to the form with
  // everything entered intact.
  if (confirmationVisible && enteredBaseUnits !== null && enteredBaseUnits > 0n) {
    return (
      <View style={styles.container}>
        <WalletSwapReviewStep
          blocker={swapBlocker}
          estimatedEndingSol={reviewedPlan === null ? null : formatSol(reviewedPlan.swap.estimatedEndingSolLamports)}
          expiresAtMs={reviewedPlan === null || phase === 'preparing' ? null : reviewedPlan.expiresAtMs}
          fee={reviewedPlan === null ? null : formatSol(reviewedPlan.swap.feeLamports)}
          from={from}
          loading={phase === 'submitting'}
          maxNotice={reviewedPlan === null ? null : maxConfirmationNotice(reviewedPlan)}
          minimumReceive={reviewedPlan === null ? null : `${formatSwapAmount(reviewedPlan.swap.minimumOutputBaseUnits, to)} ${to.symbol}`}
          onCancel={() => invalidate(false)}
          onConfirm={() => { if (reviewedPlan !== null) void submit(reviewedPlan); }}
          persistentRent={reviewedPlan === null ? null : optionalSol(reviewedPlan.swap.persistentRentLamports)}
          quoteTtlMs={WALLET_SWAP_PLAN_TTL_MS}
          rate={reviewedPlan === null ? null : quotedRateText(
            reviewedPlan.amountBaseUnits, reviewedPlan.swap.expectedOutputBaseUnits, from, to, usdcMint, usdtMint,
          )}
          receive={expectedReceive === null ? (estimate === 'loading' ? 'Getting quote…' : 'Quote unavailable') : `${formatSwapAmount(expectedReceive, to)} ${to.symbol}`}
          refreshing={phase === 'preparing'}
          requiredSol={reviewedPlan === null ? null : formatSol(reviewedPlan.swap.requiredSolLamports)}
          slippage="0.5%"
          spend={`${formatSwapAmount(reviewedPlan?.amountBaseUnits ?? enteredBaseUnits, from)} ${from.symbol}`}
          temporaryRent={reviewedPlan === null ? null : optionalSol(reviewedPlan.swap.temporaryRentLamports)}
          to={to}
        />
      </View>
    );
  }
  return (
    <View style={styles.container}>
      <SwapTokenPicker
        balanceOf={(token) => token.mint === solMint
          ? walletBalance?.solLamports ?? null
          : holdings.get(token.mint)?.baseUnits ?? null}
        label={pickerSide === 'from' ? 'Select token to pay' : 'Select token to receive'}
        onClose={closePicker}
        onSelect={(token) => selectToken(pickerSide, token)}
        options={Array.from(tokens.values())}
        origin={origin}
        selected={pickerSide === 'from' ? from : to}
        signer={session.signer}
        visible={pickerOpen}
      />
      <AmountField
        accessibilityLabel={`Amount of ${from.symbol} to swap`}
        available={sourceBalance === null ? null : `Available ${shortBalance(sourceBalance, from.decimals)} ${from.symbol}`}
        decimals={from.decimals}
        availableWarning={amountExceedsBalance}
        editable={!controlsLocked}
        label="You pay"
        maxDisabled={controlsLocked || sourceBalance === null || sourceBalance === 0n}
        onChange={(value) => {
          invalidate();
          setAmount(value);
        }}
        onMax={fillMaximum}
        token={tokenSelector('from', from)}
        value={amount}
      />
      <CardField label="You receive">
        <View accessibilityLiveRegion="polite" style={styles.receiveRow}>
          <View style={styles.receiveAmount}>
            <RollingText
              style={[styles.receive, receiveAmount === null && styles.receivePending]}
              text={receiveAmount === null ? (estimate === null ? '0' : '—') : formatSwapAmount(receiveAmount, to)}
            />
          </View>
          {tokenSelector('to', to)}
        </View>
        {typeof estimate === 'string' ? (
          <Text accessibilityLiveRegion="polite" style={styles.quoteStatus}>
            {estimate === 'loading' ? 'Getting quote…' : 'Quote unavailable'}
          </Text>
        ) : null}
      </CardField>
      {advisory}
      {/* Eases down as the check above grows, instead of jumping when a row lands. */}
      <Animated.View layout={SWAP_CHECK_LAYOUT} style={styles.action}>
        <ChunkyButton
          // Held, and dimmed, while the quote on screen is being replaced: review only a current quote.
          disabled={controlsLocked || enteredBaseUnits === null || enteredBaseUnits <= 0n || quoteHeld}
          label={recovery.state === 'checking'
            ? 'Checking swap'
            : recovery.state === 'pending'
              ? 'Swap confirming'
              : 'Review'}
          loading={recovery.state === 'checking'}
          onPress={() => void openReview()}
        />
      </Animated.View>
    </View>
  );
}

async function publicTransactionAuthority(
  owner: string,
  wallet: ReturnType<typeof useEmbeddedSolanaWallet>,
) {
  if (!isConnected(wallet)) {
    throw new Error('The main wallet is not connected.');
  }

  const publicWallet = wallet.wallets.find(
    (candidate) => candidate.walletIndex === 0,
  );

  if (
    publicWallet === undefined ||
    !isPrivyWalletAddress(owner, publicWallet.address)
  ) {
    throw new Error('The active main wallet changed. Review a fresh swap.');
  }

  return createPrivyVersionedTransactionAuthority({
    address: owner,
    provider: await publicWallet.getProvider(),
  });
}

function userMessage(cause: unknown): string {
  if (cause instanceof Error && 'code' in cause) {
    if (cause.code === 'quote_stale') return 'Review a fresh quote';
    if (cause.code === 'swap_route_unavailable') return 'No swap route';
  }
  return toastReason(cause, 'Swap failed. Try again.');
}

function logSwapFailure(phase: 'preparation' | 'submission', cause: unknown): void {
  if (!__DEV__) return;
  const error = cause as { readonly code?: unknown; readonly status?: unknown };
  console.info('[Perpal wallet swap failed]', {
    phase,
    errorName: cause instanceof Error ? cause.name : typeof cause,
    errorCode: typeof error?.code === 'string' ? error.code : 'unknown',
    status: typeof error?.status === 'number' ? error.status : 0,
  });
}

const styles = StyleSheet.create({
  container: { gap: spacing.xs },
  action: { marginTop: spacing.sm },
  receiveAmount: { flexShrink: 1, maxWidth: '100%' },
  receive: { ...typography.amountEntry, color: colors.textPrimary, includeFontPadding: false, flexShrink: 1 },
  receivePending: { color: colors.textMuted },
  quoteStatus: { ...interfaceType.figureCaption, color: colors.textSecondary },
  receiveRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
});
