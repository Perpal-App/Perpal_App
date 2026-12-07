import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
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
import { SwapTokenCheckDetails } from '@/features/portfolio/components/SwapTokenCheckDetails';
import { SwapTokenPicker, SwapTokenSelector } from '@/features/portfolio/components/SwapTokenSelector';
import { rememberSwapNotice } from '@/features/portfolio/hooks/swapNoticeSummary';
import { usePreparedWalletSwap } from '@/features/portfolio/hooks/usePreparedWalletSwap';
import { useSwapTokenContext, useSwapTokenHistory } from '@/features/portfolio/hooks/useSwapTokenContext';
import { useWalletSwapQuote } from '@/features/portfolio/hooks/useWalletSwapQuote';
import type { WalletSwapRecovery } from '@/features/portfolio/hooks/useWalletSwapRecovery';
import {
  formatSol, formatSwapAmount,
  parseSwapInput,
} from '@/features/portfolio/components/walletSwapPresentation';
import {
  createPrivyVersionedTransactionAuthority,
  isPrivyWalletAddress,
} from '@/integrations/privy/privySolanaTransactionAuthority';
import { submitWalletStablecoinSwap, type WalletStablecoinSwapPlan } from '@/integrations/solana/walletStablecoinSwap';
import { showAppToast, toastReason } from '@/storage/appToast';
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
  const embeddedWallet = useEmbeddedSolanaWallet();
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
  const [submitting, setSubmitting] = useState(false);
  const submitInFlight = useRef(false);
  const submittedSignature = useRef<string | null>(null);
  // The plan being swapped, held on screen from the tap until the swap is settled. While it signs and
  // confirms, the balances move and the build is paused, and without this the quote, the receive figure
  // and the check rows dropped to placeholders mid-swap and then collapsed again when it settled: two
  // jumps. Held, the card stays exactly as it was tapped and changes once, when the amount clears.
  const [heldPlan, setHeldPlan] = useState<WalletStablecoinSwapPlan | null>(null);
  useEffect(() => {
    if (recovery.confirmedSignature === null || recovery.confirmedSignature !== submittedSignature.current) return;
    submittedSignature.current = null;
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
  const prepared = usePreparedWalletSwap({
    amount: enteredBaseUnits,
    enabled: !controlsLocked && !insufficientSource,
    from,
    mode: amountMode,
    owner,
    rpcUrl,
    signer: session.signer,
    solBalance: walletBalance?.solLamports ?? null,
    sourceBalance,
    swapBuildUrl: config.ok ? config.value.api.swapBuildUrl : null,
    to,
  });
  const { plan } = prepared;
  const displayedPlan = heldPlan ?? prepared.displayedPlan;
  // The receive amount can render before accounts, fees, and simulation finish. SOL Max first
  // needs the fee and rent reserve, so its full wallet balance is not the amount to quote.
  const previewAmount = displayedPlan === null && !controlsLocked &&
    (amountMode === 'exact' || from.mint !== solMint || prepared.error !== null) ? enteredBaseUnits : null;
  const estimate = useWalletSwapQuote(
    origin, from.mint, to.mint, previewAmount, session.signer,
  );
  const swapDeadline = plan?.expiresAtMs ?? null;
  const canSwap = swapDeadline !== null && swapDeadline > Date.now();
  const receiveAmount = displayedPlan?.swap.expectedOutputBaseUnits ?? (typeof estimate === 'bigint' ? estimate : null);
  const fromRead = useSwapTokenContext(origin, from.mint);
  const toRead = useSwapTokenContext(origin, to.mint);
  const fromMarket = fromRead.value;
  const toMarket = toRead.value;
  const historyToken = to.mint === usdcMint || to.mint === usdtMint ? from : to;
  const historyRead = useSwapTokenHistory(origin, historyToken.mint, solMint);
  const exitRead = useWalletSwapQuote(
    origin, to.mint, from.mint,
    canSwap && !swapInProgress ? plan?.swap.expectedOutputBaseUnits ?? null : null,
    session.signer, swapDeadline,
  );
  const checkMarket = historyToken.mint === from.mint ? fromMarket : toMarket;
  const reserve = checkMarket?.liquidityUsd;
  const reservesFresh = checkMarket !== null && Date.now() - checkMarket.asOfMs <= 180_000;
  const liquidity = reservesFresh && typeof reserve === 'string' && /^\d{1,16}(?:\.\d{1,64})?$/u.test(reserve) ? Number(reserve) : null;
  const warning = liquidity !== null && liquidity < 100_000 ? `${historyToken.symbol} has low tracked liquidity.` : null;
  const cost = plan?.swap ?? heldPlan?.swap;
  // This plan verifies all signer accounts. Solana charges 5,000 lamports per required signature.
  const baseFee = cost === undefined ? 0n : BigInt(cost.transaction.message.header.numRequiredSignatures) * 5_000n;
  const additionalFee = cost === undefined ? 0n : cost.feeLamports - baseFee;
  const quoteExpected = !(insufficientSource && estimate === 'unavailable');
  const advisory = (
    <BuyExitCheck
      amount={displayedPlan?.amountBaseUnits ?? enteredBaseUnits}
      exit={typeof exitRead === 'bigint' ? exitRead : null}
      from={from}
      fromMarket={fromMarket}
      history={historyRead.value}
      historyPending={historyRead.pending}
      marketPending={fromRead.pending || toRead.pending}
      historySymbol={historyToken.symbol}
      receive={receiveAmount}
      refreshAtMs={swapDeadline}
      refreshing={prepared.pending}
      quoteExpected={quoteExpected}
      exitUnavailable={exitRead === 'unavailable'}
      sourceFee={null}
      to={to}
      toMarket={toMarket}
      usdcMint={usdcMint}
      usdtMint={usdtMint}
      details={<SwapTokenCheckDetails
        key={historyToken.mint}
        liquidity={liquidity}
        mint={historyToken.mint}
        origin={origin}
        rpcUrl={rpcUrl}
        signer={session.signer}
      />}
      warning={warning}
    />
  );
  useActionCardLock(submitting);

  const invalidate = () => {
    setAmountMode('exact');
    prepared.refresh();
  };

  // Turns the swap around: what was received is now paid, and the amount carries over as what the
  // quote said would come back, so the figure stays meaningful (69 USDC → 1.16 SOL flips to 1.16 SOL).
  const swapSides = () => {
    if (submitInFlight.current || controlsLocked) return;
    const carried = receiveAmount === null ? '' : formatSwapAmount(receiveAmount, to);
    invalidate();
    setPair({ from: to, to: from });
    setAmount(carried);
  };
  const selectToken = (side: 'from' | 'to', token: SwapToken) => {
    if (submitInFlight.current || token.mint === (side === 'from' ? from : to).mint) return;
    invalidate();
    setPair(side === 'from'
      ? { from: token, to: token.mint === to.mint ? from : to }
      : { from: token.mint === from.mint ? to : from, to: token });
    setAmount('');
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
    const relay = { sending: true };
    submitInFlight.current = true;
    recovery.startProgress();
    setHeldPlan(plan);
    setSubmitting(true);
    Keyboard.dismiss();
    try {
      await submitWalletStablecoinSwap({
        plan,
        requestSigner: session.signer,
        rpcUrl: config.value.api.rpcUrl,
        transactionAuthority: () => publicTransactionAuthority(plan.owner, embeddedWallet),
        onCheckpoint: (signature) => {
          submittedSignature.current = signature;
          rememberSwapNotice(signature, {
            amount: `${formatSwapAmount(plan.amountBaseUnits, plan.from)} ${plan.from.symbol}`,
            tokens: [plan.from.symbol, plan.to.symbol],
          });
          recovery.resume(() => relay.sending);
        },
      });
    } catch (cause) {
      logSwapFailure(cause);
      showAppToast({ outcome: 'error', message: userMessage(cause) });
      recovery.stopProgress();
    } finally {
      relay.sending = false;
      submitInFlight.current = false;
      prepared.refresh();
      setSubmitting(false);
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
      {additionalFee > 0n ? <Text style={styles.cost}>Extra network fee · {formatSol(additionalFee)}</Text> : null}
      {cost === undefined || cost.persistentRentLamports <= 0n ? null : (
        <Text style={styles.cost}>Token account rent · {formatSol(cost.persistentRentLamports)}</Text>
      )}
      {cost === undefined || cost.temporaryRentLamports <= 0n ? null : (
        <Text style={styles.cost}>Temporary reserve · {formatSol(cost.temporaryRentLamports)} returned in the swap</Text>
      )}
      {prepared.error === null || controlsLocked ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.cost}>{userMessage(prepared.error, 'Quote unavailable. Refreshing…')}</Text>
      )}
      {/* The action is the card's last row. The card is anchored to the bottom of the screen, so this
          row stays put while the quote, fees and Trade check land above it: they grow the card upward.
          It glides on the card's own resize curve, so as the card's top edge moves it holds still
          instead of snapping to its new place and riding back. Its height never changes with its
          label, and a short balance turns it red and names the shortfall in place of a status line. */}
      <Animated.View {...(reduceMotion ? {} : { layout: SWAP_CHECK_LAYOUT })} style={styles.action}>
        <ChunkyButton
          // Greyed out from the tap until the swap is settled, then live again for the next one.
          disabled={swapInProgress || !canSwap}
          disabledAtMs={swapDeadline}
          interactionLocked={swapInProgress}
          label={insufficientSource && !controlsLocked && !swapInProgress ? `Not enough ${from.symbol}` : 'Swap'}
          onPress={() => void submit()}
          variant={insufficientSource && !controlsLocked && !swapInProgress ? 'red' : 'primary'}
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
    throw new Error('The active wallet changed. Refresh the quote.');
  }

  return createPrivyVersionedTransactionAuthority({
    address: owner,
    provider: await publicWallet.getProvider(),
  });
}

function userMessage(cause: unknown, fallback = 'Swap failed. Try again.'): string {
  if (cause instanceof Error && 'code' in cause) {
    if (cause.code === 'quote_stale') return 'Quote changed. Try again.';
    if (cause.code === 'swap_route_unavailable') return 'No swap route';
    if (cause.code === 'swap_build_failed') return 'Jupiter quote unavailable.';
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
  // 8 from the gap plus 8 here: 16 between the Trade check and the action.
  action: { marginTop: spacing.xs },
  receiveAmount: { flexShrink: 1, maxWidth: '100%' },
  receive: { ...typography.amountEntry, color: colors.textPrimary, includeFontPadding: false, flexShrink: 1 },
  receivePending: { color: colors.textMuted },
  cost: { ...typography.caption, color: colors.textSecondary, paddingHorizontal: spacing.xs },
  receiveRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
});
