import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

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
import { DetailRows } from '@/features/portfolio/components/cardForm/DetailRows';
import { QuoteTimer } from '@/features/portfolio/components/QuoteTimer';
import { SwapTokenPicker, SwapTokenSelector } from '@/features/portfolio/components/SwapTokenSelector';
import { usePreparedWalletSwap } from '@/features/portfolio/hooks/usePreparedWalletSwap';
import { useSwapTokenContext, useSwapTokenHistory } from '@/features/portfolio/hooks/useSwapTokenContext';
import { useWalletSwapQuote, useWalletSwapQuoteState } from '@/features/portfolio/hooks/useWalletSwapQuote';
import { useWalletSwapRecovery } from '@/features/portfolio/hooks/useWalletSwapRecovery';
import {
  formatSol,
  formatSwapAmount,
  optionalSol,
  parseSwapInput,
} from '@/features/portfolio/components/walletSwapPresentation';
import {
  createPrivyVersionedTransactionAuthority,
  isPrivyWalletAddress,
} from '@/integrations/privy/privySolanaTransactionAuthority';
import {
  submitWalletStablecoinSwap,
  WALLET_SWAP_PLAN_TTL_MS,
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
  const solLogo = metadata?.get(solMint)?.imageUrl ?? null;
  const usdcLogo = metadata?.get(usdcMint)?.imageUrl ?? null;
  const sol = useMemo<SwapToken>(() => ({ mint: solMint, symbol: 'SOL', decimals: 9, imageUrl: solLogo }), [solMint, solLogo]);
  const usdc = useMemo<SwapToken>(() => ({ mint: usdcMint, symbol: 'USDC', decimals: 6, imageUrl: usdcLogo }), [usdcMint, usdcLogo]);
  const { from, to } = pair ?? { from: usdc, to: sol };
  const [amount, setAmount] = useState('');
  const [amountMode, setAmountMode] = useState<'exact' | 'max'>('exact');
  const [swapError, setSwapError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitInFlight = useRef(false);
  const owner = session.mainWalletAddress;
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
  const amountExceedsBalance = sourceBalance !== null && enteredBaseUnits !== null && enteredBaseUnits > sourceBalance;
  const recovery = useWalletSwapRecovery({ onBalancesChanged, owner, rpcUrl, signer: session.signer });
  // Older builds could leave a signed swap pending under the trading address.
  useWalletSwapRecovery({
    onBalancesChanged,
    owner: session.address === owner ? null : session.address,
    rpcUrl,
    signer: session.signer,
  });
  const controlsLocked = submitting || recovery.blocked;
  const walletReady = config.ok && owner !== null && session.signer !== null;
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
  const { displayedPlan, plan } = prepared;
  const forward = useWalletSwapQuoteState(origin, from.mint, to.mint, displayedPlan === null ? enteredBaseUnits : null, session.signer);
  const estimate = forward.value;
  const receiveAmount = displayedPlan?.swap.expectedOutputBaseUnits ?? (typeof estimate === 'bigint' ? estimate : null);
  const fromMarket = useSwapTokenContext(origin, from.mint);
  const toMarket = useSwapTokenContext(origin, to.mint);
  const historyToken = to.mint === usdcMint || to.mint === usdtMint ? from : to;
  const history = useSwapTokenHistory(origin, historyToken.mint, solMint);
  const exit = useWalletSwapQuote(origin, to.mint, from.mint, receiveAmount, session.signer);
  const advisory = (
    <BuyExitCheck
      amount={displayedPlan?.amountBaseUnits ?? enteredBaseUnits}
      exit={typeof exit === 'bigint' ? exit : null}
      from={from}
      fromMarket={fromMarket}
      history={history}
      historySymbol={historyToken.symbol}
      receive={receiveAmount}
      refreshAtMs={displayedPlan === null ? forward.expiresAtMs : null}
      refreshing={displayedPlan === null && forward.refreshing}
      quotePending={displayedPlan === null && estimate === 'loading'}
      exitPending={exit === 'loading'}
      sourceBalance={displayedPlan?.sourceBalanceBaseUnits ?? sourceBalance}
      to={to}
      toMarket={toMarket}
      usdcMint={usdcMint}
      usdtMint={usdtMint}
    />
  );
  const preparationError = enteredBaseUnits !== null && enteredBaseUnits > 0n
    ? !walletReady ? 'Wallet unavailable'
      : insufficientSource ? `Not enough ${from.symbol}`
        : prepared.error === null ? null : userMessage(prepared.error)
    : null;
  const canRetryQuote = prepared.error !== null && walletReady && !insufficientSource;
  useActionCardLock(submitting);

  const invalidate = () => {
    setSwapError(null);
    setAmountMode('exact');
    prepared.refresh();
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
    if (submitInFlight.current || controlsLocked || plan === null || plan.owner !== owner ||
      !config.ok || session.signer === null || insufficientSource) return;
    if (plan.expiresAtMs <= Date.now()) {
      prepared.refresh();
      return;
    }
    if (recovery.isBlocked()) {
      setSwapError('Swap still confirming');
      return;
    }
    const notificationScope = captureInAppNotificationScope();
    submitInFlight.current = true;
    setSubmitting(true);
    setSwapError(null);
    Keyboard.dismiss();
    try {
      const transactionAuthority = await publicTransactionAuthority(plan.owner, embeddedWallet);
      const result = await submitWalletStablecoinSwap({
        plan,
        requestSigner: session.signer,
        rpcUrl: config.value.api.rpcUrl,
        transactionAuthority,
      });
      const confirmed = result.status === 'confirmed';
      if (!confirmed) recovery.resume();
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
        toast: `${confirmed ? 'Swapped to' : 'Swapping to'} ${plan.to.symbol}`,
        message: `${formatSwapAmount(plan.amountBaseUnits, plan.from)} ${plan.from.symbol} → ${plan.to.symbol}.`,
      });
    } catch (cause) {
      logSwapFailure(cause);
      setSwapError(userMessage(cause));
      recovery.resume();
    } finally {
      submitInFlight.current = false;
      prepared.refresh();
      setSubmitting(false);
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

  const persistentRent = displayedPlan === null ? null : optionalSol(displayedPlan.swap.persistentRentLamports);
  const temporaryRent = displayedPlan === null ? null : optionalSol(displayedPlan.swap.temporaryRentLamports);
  const quoteStatus = swapError ?? preparationError ?? (prepared.pending
    ? displayedPlan === null ? 'Checking quote and fees…' : 'Updating quote…'
    : null);
  const receiveField = (
    <CardField
      label="Estimated receive"
      accessory={displayedPlan === null || submitting ? null : (
        <QuoteTimer expiresAtMs={displayedPlan.expiresAtMs} refreshing={prepared.pending} totalMs={WALLET_SWAP_PLAN_TTL_MS} />
      )}
    >
      <View accessibilityLiveRegion="polite" style={styles.receiveRow}>
        <View style={styles.receiveAmount}>
          <RollingText
            style={[styles.receive, receiveAmount === null && styles.receivePending]}
            text={receiveAmount === null
              ? enteredBaseUnits === null || enteredBaseUnits === 0n ? '0' : '—'
              : formatSwapAmount(receiveAmount, to)}
          />
        </View>
        {tokenSelector('to', to)}
      </View>
      {displayedPlan === null ? null : (
        <DetailRows rows={[
          { label: 'Minimum received', value: `${formatSwapAmount(displayedPlan.swap.minimumOutputBaseUnits, to)} ${to.symbol}` },
          { label: 'Network fee', value: formatSol(displayedPlan.swap.feeLamports) },
          ...(persistentRent === null ? [] : [{ label: 'Account rent', value: persistentRent }]),
          ...(temporaryRent === null ? [] : [{ label: 'Refundable rent', value: temporaryRent }]),
        ]} />
      )}
      {quoteStatus === null ? null : <Text accessibilityLiveRegion="polite" style={styles.quoteStatus}>{quoteStatus}</Text>}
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
        availableWarning={insufficientSource}
        editable={!controlsLocked}
        label="You pay"
        maxDisabled={controlsLocked || sourceBalance === null || sourceBalance === 0n}
        onChange={(value) => {
          if (submitInFlight.current) return;
          invalidate();
          setAmount(value);
        }}
        onMax={fillMaximum}
        token={tokenSelector('from', from)}
        value={amountMode === 'max' && displayedPlan !== null ? formatSwapAmount(displayedPlan.amountBaseUnits, from) : amount}
      />
      {receiveField}
      <Animated.View layout={SWAP_CHECK_LAYOUT} style={styles.action}>
        <ChunkyButton
          disabled={controlsLocked || (plan === null && !canRetryQuote)}
          label={submitting ? 'Swapping' : recovery.state === 'checking'
            ? 'Checking swap'
            : recovery.state === 'pending'
              ? 'Swap confirming'
              : canRetryQuote ? 'Refresh quote' : 'Swap'}
          loading={submitting || recovery.state === 'checking'}
          onPress={() => {
            if (canRetryQuote) {
              setSwapError(null);
              prepared.refresh();
            } else void submit();
          }}
        />
      </Animated.View>
      {advisory}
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

function userMessage(cause: unknown): string {
  if (cause instanceof Error && 'code' in cause) {
    if (cause.code === 'quote_stale') return 'Quote changed. Try again.';
    if (cause.code === 'swap_route_unavailable') return 'No swap route';
  }
  return toastReason(cause, 'Swap failed. Try again.');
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
  action: { marginTop: spacing.sm },
  receiveAmount: { flexShrink: 1, maxWidth: '100%' },
  receive: { ...typography.amountEntry, color: colors.textPrimary, includeFontPadding: false, flexShrink: 1 },
  receivePending: { color: colors.textMuted },
  quoteStatus: { ...interfaceType.figureCaption, color: colors.textSecondary },
  receiveRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
});
