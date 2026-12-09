import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';

import { useActionCardLock } from '@/components/ui/ActionCard';
import { NATIVE_MINT } from '@solana/spl-token';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { RollingText } from '@/components/motion/RollingText';
import { readAppConfig } from '@/config/appConfig';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { BuyExitCheck, SWAP_CHECK_LAYOUT } from '@/features/portfolio/components/BuyExitCheck';
import { AmountField } from '@/features/portfolio/components/cardForm/AmountField';
import { shortBalance } from '@/features/portfolio/components/cardForm/amountEntry';
import { CardField } from '@/features/portfolio/components/cardForm/CardField';
import { SwapSides, SwapSideSlot } from '@/features/portfolio/components/SwapSides';
import { SwapTokenPicker, SwapTokenSelector } from '@/features/portfolio/components/SwapTokenSelector';
import { rememberSwapNotice } from '@/features/portfolio/hooks/swapNoticeSummary';
import { usePreparedWalletSwap } from '@/features/portfolio/hooks/usePreparedWalletSwap';
import { useSwapTokenChecks } from '@/features/portfolio/hooks/useSwapTokenChecks';
import { useSwapTokenContext, useSwapTokenHistory } from '@/features/portfolio/hooks/useSwapTokenContext';
import type { SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';
import {
  useRecentWalletSwapQuotes, useWalletSwapQuote, walletSwapQuoteError,
} from '@/features/portfolio/hooks/useWalletSwapQuote';
import type { WalletSwapRecovery } from '@/features/portfolio/hooks/useWalletSwapRecovery';
import {
  formatSol, formatSwapAmount, formatSwapAmountShort,
  parseSwapInput,
} from '@/features/portfolio/components/walletSwapPresentation';
import { isPositiveU64String } from '@/integrations/solana/swapExitQuoteProtocol';
import { submitWalletStablecoinSwap, type WalletStablecoinSwapPlan } from '@/integrations/solana/walletStablecoinSwap';
import { showAppToast, TOAST_MESSAGE_LIMIT, toastReason } from '@/storage/appToast';
import { colors, spacing, typography } from '@/theme/tokens';
import { isSwapTokenDecimals, type SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';


export function WalletSwapPanel({
  balances,
  initialToken,
  recovery,
}: {
  readonly balances: WalletBalances | null;
  readonly initialToken?: SwapToken | undefined;
  readonly recovery: WalletSwapRecovery;
}) {
  const config = readAppConfig();
  const session = useTradingSession();
  const reduceMotion = useReducedMotion();
  const [pickerSide, setPickerSide] = useState<'from' | 'to'>('from');
  const [pickerOpen, setPickerOpen] = useState(false);
  const closePicker = useCallback(() => setPickerOpen(false), []);
  const [pair, setPair] = useState<{ from: SwapToken; to: SwapToken } | null>(null);
  const usdcMint = config.ok ? config.value.perps.usdcMint : '';
  const usdtMint = config.ok ? config.value.perps.usdtMint : '';
  const origin = config.ok ? config.value.api.origin : null;
  const solMint = NATIVE_MINT.toBase58();
  const metadata = balances?.tokenMetadata;
  const solLogo = metadata?.get(solMint)?.imageUrl ?? null;
  const usdcLogo = metadata?.get(usdcMint)?.imageUrl ?? null;
  const sol = useMemo<SwapToken>(() => ({ mint: solMint, symbol: 'SOL', decimals: 9, imageUrl: solLogo }), [solMint, solLogo]);
  const usdc = useMemo<SwapToken>(() => ({ mint: usdcMint, symbol: 'USDC', decimals: 6, imageUrl: usdcLogo }), [usdcMint, usdcLogo]);
  const { from, to } = pair ?? (initialToken?.mint === usdcMint
    ? { from: sol, to: usdc }
    : { from: usdc, to: initialToken ?? sol });
  const [amount, setAmount] = useState('');
  const [amountMode, setAmountMode] = useState<'exact' | 'max'>('exact');
  const previousDirection = useRef<{
    readonly key: string;
    readonly amount: string;
    readonly mode: typeof amountMode;
  } | null>(null);
  const recentQuotes = useRecentWalletSwapQuotes();
  const [submitting, setSubmitting] = useState(false);
  const submitInFlight = useRef<{ sending: boolean; acknowledged: boolean } | null>(null);
  const submittedSignature = useRef<string | null>(null);
  // The plan being swapped, held on screen from the tap until the swap is settled. While it signs and
  // confirms, the balances move and the build is paused, and without this the quote, the receive figure
  // and the check rows dropped to placeholders mid-swap and then collapsed again when it settled: two
  // jumps. Held, the card stays exactly as it was tapped and changes once, when the amount clears.
  const [heldPlan, setHeldPlan] = useState<WalletStablecoinSwapPlan | null>(null);
  useEffect(() => {
    if (recovery.confirmedSignature === null || recovery.confirmedSignature !== submittedSignature.current) return;
    submittedSignature.current = null;
    submitInFlight.current = null;
    setSubmitting(false);
    previousDirection.current = null;
    setAmount('');
    setAmountMode('exact');
    setHeldPlan(null);
  }, [recovery.confirmedSignature]);
  const owner = session.mainWalletAddress;
  const rpcUrl = config.ok ? config.value.api.rpcUrl : null;
  const mainWallet = balances?.mainWallet;
  const walletBalance = mainWallet?.ownerAddress === owner ? mainWallet : null;
  const holdings = useMemo(() => new Map(walletBalance?.holdings.map((holding) => [holding.mint, holding])),
    [walletBalance?.holdings]);
  const tokens = useMemo(() => {
    const available = new Map([sol, usdc, from, to].map((token) => [token.mint, token]));
    for (const holding of holdings.values()) {
      if (available.has(holding.mint) || !isSwapTokenDecimals(holding.decimals)) continue;
      const details = metadata?.get(holding.mint);
      available.set(holding.mint, {
        mint: holding.mint, decimals: holding.decimals, imageUrl: details?.imageUrl ?? null,
        symbol: details?.symbol ?? holding.mint.slice(0, 6),
      });
    }
    return Array.from(available.values());
  }, [from, holdings, metadata, sol, to, usdc]);
  const balanceOf = (token: SwapToken) => walletBalance === null ? null
    : token.mint === solMint ? walletBalance.solLamports
      : token.mint === usdcMint ? walletBalance.usdcBaseUnits : holdings.get(token.mint)?.baseUnits ?? 0n;
  const sourceBalance = balanceOf(from);
  const solBalance = walletBalance?.solLamports ?? null;
  const enteredBaseUnits = parseSwapInput(amount, from);
  const amountExceedsBalance = sourceBalance !== null && enteredBaseUnits !== null && enteredBaseUnits > sourceBalance;
  const controlsLocked = submitting || recovery.blocked;
  const swapInProgress = submitting || recovery.pending;
  // A swap that ended without confirming (rejected, failed, given up on) lets go of its plan too, so
  // the form goes back to live quotes for the same amount.
  useEffect(() => {
    if (!swapInProgress) setHeldPlan(null);
  }, [swapInProgress]);
  const insufficientSource = amountMode === 'exact' && amountExceedsBalance;
  const nativeMax = amountMode === 'max' && from.mint === solMint;
  // A typed amount only needs a Jupiter market quote. SOL Max has no exact amount until fees and rent are reserved.
  const estimate = useWalletSwapQuote(
    recentQuotes, origin, from.mint, to.mint, controlsLocked || nativeMax ? null : enteredBaseUnits, session.signer,
  );
  const prepared = usePreparedWalletSwap({
    amount: enteredBaseUnits,
    enabled: !controlsLocked && !insufficientSource && sourceBalance !== null && solBalance !== null && solBalance > 0n,
    from,
    mode: amountMode,
    owner,
    rpcUrl,
    signer: session.signer,
    solBalance,
    sourceBalance,
    swapBuildUrl: config.ok ? config.value.api.swapBuildUrl : null,
    to,
  });
  const { plan } = prepared;
  const fundingCode = prepared.error instanceof Error && 'code' in prepared.error ? prepared.error.code : null;
  const lacksSource = insufficientSource || fundingCode === 'insufficient_balance';
  const lacksSol = solBalance === 0n || fundingCode === 'insufficient_sol';
  const fundingBlocked = lacksSource || lacksSol;
  const sourceShortfall = `Not enough ${from.symbol}.`;
  const fundingError = !fundingBlocked || controlsLocked || swapInProgress || pickerOpen ||
    !isPositiveU64String(enteredBaseUnits?.toString()) ? null : lacksSource
    ? (sourceShortfall.length <= TOAST_MESSAGE_LIMIT ? sourceShortfall : 'Insufficient balance.')
    : toastReason(prepared.error, 'Not enough SOL for fees.');
  useEffect(() => {
    if (fundingError !== null) showAppToast({ outcome: 'error', message: fundingError });
  }, [fundingError]);
  const quoteToasts = useRef({ draft: '', messages: new Set<string>() });
  const quoteDraft = [owner, from.mint, to.mint, amountMode, enteredBaseUnits].join(':');
  const preparationError = fundingBlocked || prepared.error === null ? null
    : userMessage(prepared.error, 'Couldn’t prepare swap.');
  const indicativeError = origin !== null && session.signer !== null &&
    from.mint !== to.mint && isPositiveU64String(enteredBaseUnits?.toString())
    ? walletSwapQuoteError(estimate) : null;
  const quoteError = controlsLocked || pickerOpen || plan !== null || fundingError !== null ? null
    : preparationError ?? indicativeError;
  useEffect(() => {
    const seen = quoteToasts.current;
    if (plan !== null || seen.draft !== quoteDraft) {
      seen.draft = quoteDraft;
      seen.messages.clear();
    }
    if (quoteError === null || seen.messages.has(quoteError)) return;
    seen.messages.add(quoteError);
    showAppToast({ outcome: 'error', message: quoteError });
  }, [plan, quoteDraft, quoteError]);

  const displayedPlan = heldPlan ?? plan ?? (nativeMax ? prepared.displayedPlan : null);
  const swapDeadline = plan?.expiresAtMs ?? null;
  const canSwap = !controlsLocked && !fundingBlocked && swapDeadline !== null && swapDeadline > Date.now();
  const receiveAmount = displayedPlan?.swap.expectedOutputBaseUnits ??
    (typeof estimate === 'bigint' ? estimate : null);
  const fromMarket = useSwapTokenContext(origin, from.mint);
  const toMarket = useSwapTokenContext(origin, to.mint);
  const historyToken = to.mint === usdcMint || to.mint === usdtMint ? from : to;
  const historyRead = useSwapTokenHistory(origin, historyToken.mint, solMint);
  const exitRead = useWalletSwapQuote(
    recentQuotes, origin, to.mint, from.mint,
    canSwap && !swapInProgress ? plan?.swap.expectedOutputBaseUnits ?? null : null,
    session.signer, swapDeadline,
  );
  const checkMarket = historyToken.mint === from.mint ? fromMarket : toMarket;
  const reserve = checkMarket?.liquidityUsd;
  const reservesFresh = checkMarket !== null && Date.now() - checkMarket.asOfMs <= 180_000;
  const liquidity = reservesFresh && typeof reserve === 'string' && /^\d{1,16}(?:\.\d{1,64})?$/u.test(reserve) ? Number(reserve) : null;
  const warning = liquidity !== null && liquidity < 100_000 ? `${historyToken.symbol} has low tracked liquidity.` : null;
  // The quote on screen (held through a refresh and through signing), for its lines in the details.
  const cost = displayedPlan?.swap;
  const quoteExpected = displayedPlan !== null || prepared.pending;
  const tokenChecks = useSwapTokenChecks({ liquidity, mint: historyToken.mint, origin, rpcUrl, signer: session.signer });
  const quoteRows: SwapCheckRow[] = enteredBaseUnits === null || enteredBaseUnits === 0n || !quoteExpected ? [] : [
    {
      id: 'minimum', icon: 'bullseye', label: 'Minimum received',
      value: cost === undefined ? null : `${formatSwapAmountShort(cost.minimumOutputBaseUnits, to)} ${to.symbol}`,
    },
    ...(cost !== undefined && cost.persistentRentLamports > 0n ? [
      { id: 'rent', icon: 'wallet' as const, label: 'Account rent', value: formatSol(cost.persistentRentLamports) },
    ] : []),
  ];
  const advisory = (
    <BuyExitCheck
      amount={displayedPlan?.amountBaseUnits ?? enteredBaseUnits}
      quoteRows={quoteRows}
      tokenChecks={tokenChecks}
      exit={typeof exitRead === 'bigint' ? exitRead : null}
      from={from}
      history={historyRead.value}
      historyPending={historyRead.pending}
      historySymbol={historyToken.symbol}
      receive={receiveAmount}
      refreshAtMs={swapDeadline}
      refreshing={prepared.pending}
      quoteExpected={quoteExpected}
      exitUnavailable={walletSwapQuoteError(exitRead) !== null || !quoteExpected || fundingBlocked}
      toMint={to.mint}
      warning={warning}
    />
  );
  useActionCardLock(submitting);

  const invalidate = () => {
    setAmountMode('exact');
    prepared.refresh();
  };

  const swapSides = () => {
    if (submitInFlight.current || controlsLocked) return;
    const previous = previousDirection.current;
    const reversedKey = [owner, to.mint, from.mint].join(':');
    // Switching back before the reverse quote arrives restores the original draft.
    const restore = receiveAmount === null && previous?.key === reversedKey ? previous : null;
    previousDirection.current = { key: [owner, from.mint, to.mint].join(':'), amount, mode: amountMode };
    setPair({ from: to, to: from });
    setAmount(receiveAmount === null ? restore?.amount ?? '' : formatSwapAmount(receiveAmount, to));
    setAmountMode(restore?.mode ?? 'exact');
  };
  const selectToken = (side: 'from' | 'to', token: SwapToken) => {
    if (submitInFlight.current || controlsLocked || token.mint === (side === 'from' ? from : to).mint) return;
    const next = side === 'from'
      ? { from: token, to: token.mint === to.mint ? from : to }
      : { from: token.mint === from.mint ? to : from, to: token };
    previousDirection.current = null;
    setPair(next);
    if (next.from.mint !== from.mint) {
      setAmount('');
      setAmountMode('exact');
    }
  };

  const fillMaximum = () => {
    if (submitInFlight.current || controlsLocked || sourceBalance === null || sourceBalance <= 0n) return;
    invalidate();
    setAmount(formatSwapAmount(sourceBalance, from));
    setAmountMode('max');
  };

  const submit = async () => {
    if (!canSwap || submitInFlight.current || plan === null || plan.owner !== owner ||
      !config.ok || session.signer === null || swapDeadline === null ||
      swapDeadline <= Date.now() || recovery.isBlocked()) return;
    const relay = { sending: true, acknowledged: false };
    let checkpointed = false;
    submitInFlight.current = relay;
    recovery.startProgress();
    setHeldPlan(plan);
    setSubmitting(true);
    Keyboard.dismiss();
    try {
      const result = await submitWalletStablecoinSwap({
        plan,
        requestSigner: session.signer,
        rpcUrl: config.value.api.rpcUrl,
        transactionAuthority: () => session.versionedSigner(plan.owner),
        onCheckpoint: (signature, signedAtMs) => {
          checkpointed = true;
          submittedSignature.current = signature;
          rememberSwapNotice(signature, {
            amount: `${formatSwapAmount(plan.amountBaseUnits, plan.from)} ${plan.from.symbol}`,
            tokens: [plan.from.symbol, plan.to.symbol],
          });
          recovery.resume({
            isActive: () => relay.sending || relay.acknowledged,
            signedAtMs,
            traceId: plan.idempotencyKey,
          });
        },
      });
      relay.acknowledged = result.status === 'submitted';
    } catch (cause) {
      logSwapFailure(cause);
      showAppToast({ outcome: 'error', message: userMessage(cause) });
      recovery.stopProgress();
    } finally {
      relay.sending = false;
      if (submitInFlight.current === relay) {
        submitInFlight.current = null;
        if (!checkpointed) prepared.refresh();
        setSubmitting(false);
      }
    }
  };

  const tokenSelector = (side: 'from' | 'to', selected: SwapToken) => {
    const market = side === 'from' ? fromMarket : toMarket;
    return (
      <SwapSideSlot side={side === 'from' ? 'top' : 'bottom'}>
      <SwapTokenSelector
        disabled={controlsLocked}
        label={side === 'from' ? 'Select token to pay' : 'Select token to receive'}
        onOpen={() => { setPickerSide(side); setPickerOpen(true); }}
        selected={market === null || market.imageUrl === null
          ? selected : { ...selected, imageUrl: market.imageUrl }}
      />
      </SwapSideSlot>
    );
  };

  const receiveField = (
    <CardField label="You receive">
      <View accessibilityLiveRegion="polite" style={styles.receiveRow}>
        <View style={styles.receiveAmount}>
          <SwapSideSlot side="bottom">
            <RollingText
              style={[styles.receive, receiveAmount === null && styles.receivePending]}
              text={receiveAmount === null
                ? enteredBaseUnits === null || enteredBaseUnits === 0n ? '0' : '—'
                : formatSwapAmount(receiveAmount, to)}
            />
          </SwapSideSlot>
        </View>
        {tokenSelector('to', to)}
      </View>
    </CardField>
  );

  return (
    <View style={styles.container}>
      <SwapTokenPicker
        balanceOf={(token) => token.mint === solMint
          ? walletBalance?.solLamports ?? null
          : holdings.get(token.mint)?.baseUnits ?? null}
        label={pickerSide === 'from' ? 'Select token to pay' : 'Select token to receive'}
        onClose={closePicker}
        onSelect={(token) => selectToken(pickerSide, token)}
        options={tokens}
        origin={origin}
        selected={pickerSide === 'from' ? from : to}
        signer={session.signer}
        visible={pickerOpen}
      />
      <SwapSides
        bottom={receiveField}
        disabled={controlsLocked}
        onFlip={swapSides}
        top={(
          <AmountField
            accessibilityLabel={`Amount of ${from.symbol} to swap`}
            available={sourceBalance === null ? null : `Available ${shortBalance(sourceBalance, from.decimals)} ${from.symbol}`}
            decimals={from.decimals}
            availableWarning={insufficientSource && !swapInProgress}
            editable={!controlsLocked}
            label="You pay"
            maxDisabled={controlsLocked || sourceBalance === null || sourceBalance === 0n}
            onChange={(value) => {
              if (submitInFlight.current) return;
              if (value === '') previousDirection.current = null;
              setAmountMode('exact');
              setAmount(value);
            }}
            onMax={fillMaximum}
            token={tokenSelector('from', from)}
            value={amountMode === 'max' && displayedPlan !== null ? formatSwapAmount(displayedPlan.amountBaseUnits, from) : amount}
          />
        )}
      />
      {advisory}
      {/* The action stays anchored while quote and execution details update above it. */}
      <Animated.View {...(reduceMotion ? {} : { layout: SWAP_CHECK_LAYOUT })} style={styles.action}>
        <ChunkyButton
          // Greyed out from the tap until the swap is settled, then live again for the next one.
          disabled={swapInProgress || !canSwap}
          disabledAtMs={swapDeadline}
          interactionLocked={swapInProgress}
          label={fundingBlocked && !controlsLocked && !swapInProgress ? `Not enough ${lacksSource ? from.symbol : 'SOL'}` : 'Swap'}
          onPress={() => void submit()}
          variant={fundingBlocked && !controlsLocked ? 'grey' : 'primary'}
        />
      </Animated.View>
    </View>
  );
}

function userMessage(cause: unknown, fallback = 'Swap failed. Try again.'): string {
  if (cause instanceof Error && 'code' in cause) {
    if (cause.code === 'quote_stale') return 'Quote changed. Try again.';
    if (cause.code === 'swap_route_unavailable') return 'No route. Change amount.';
    if (cause.code === 'swap_build_failed') return 'Jupiter quote unavailable.';
    if (cause.code === 'rate_limited') return 'Quotes busy. Retrying.';
    if (cause.code === 'request_timeout' || cause.code === 'swap_build_timeout') return 'Quote timed out. Retrying.';
    if (cause.code === 'auth_expired') return 'Check device date and time.';
    if (cause.code === 'network_error') return 'Connection failed. Retrying.';
    if (cause.code === 'simulation_failed') return 'Swap preview failed.';
  }
  return toastReason(cause, fallback);
}

function logSwapFailure(cause: unknown): void {
  if (!__DEV__) return;
  const error = cause as { readonly code?: unknown; readonly status?: unknown };
  console.info('[Perpal wallet swap failed]', {
    phase: 'submission',
    errorName: cause instanceof Error ? cause.name : typeof cause,
    errorCode: typeof error?.code === 'string' ? error.code : 'unknown',
    status: typeof error?.status === 'number' ? error.status : 0,
  });
}

const styles = StyleSheet.create({
  container: { gap: spacing.xs },
  // 8 from the gap plus 8 here: 16 between the check panel and the action.
  action: { marginTop: spacing.xs },
  receiveAmount: { flexShrink: 1, maxWidth: '100%' },
  receive: { ...typography.amountEntry, color: colors.textPrimary, includeFontPadding: false, flexShrink: 1 },
  receivePending: { color: colors.textMuted },
  receiveRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
});
