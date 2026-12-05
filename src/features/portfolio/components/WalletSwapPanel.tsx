import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';

import { useActionCardLock } from '@/components/ui/ActionCard';
import { NATIVE_MINT } from '@solana/spl-token';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { RollingText } from '@/components/motion/RollingText';
import { readAppConfig } from '@/config/appConfig';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { BuyExitCheck } from '@/features/portfolio/components/BuyExitCheck';
import { AmountField } from '@/features/portfolio/components/cardForm/AmountField';
import { shortBalance } from '@/features/portfolio/components/cardForm/amountEntry';
import { CardField } from '@/features/portfolio/components/cardForm/CardField';
import { SwapTokenContextLine } from '@/features/portfolio/components/SwapTokenContextLine';
import { SwapTokenPicker, SwapTokenSelector } from '@/features/portfolio/components/SwapTokenSelector';
import { WalletSwapConfirmationDialog } from '@/features/portfolio/components/WalletSwapConfirmationDialog';
import { useSwapTokenContext } from '@/features/portfolio/hooks/useSwapTokenContext';
import { useWalletSwapQuote } from '@/features/portfolio/hooks/useWalletSwapQuote';
import { useWalletSwapRecovery } from '@/features/portfolio/hooks/useWalletSwapRecovery';
import {
  formatSol,
  formatSwapAmount,
  formatSwapExpiry,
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
  type WalletStablecoinSwapPlan,
} from '@/integrations/solana/walletStablecoinSwap';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { toastReason } from '@/storage/appToast';
import { colors, spacing, typography } from '@/theme/tokens';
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
  const estimate = useWalletSwapQuote(origin, from.mint, to.mint, enteredBaseUnits, session.signer);
  const receiveAmount = typeof estimate === 'bigint' ? estimate : null;
  const reviewedPlan = plan?.owner === owner ? plan : null;
  const fromContext = useSwapTokenContext(origin, from.mint);
  const toContext = useSwapTokenContext(origin, to.mint);
  const exit = useWalletSwapQuote(
    origin, to.mint, from.mint, reviewedPlan?.swap.minimumOutputBaseUnits ?? receiveAmount, session.signer,
  );
  const advisory = (compact: boolean) => (
    <BuyExitCheck
      amount={reviewedPlan?.amountBaseUnits ?? (enteredBaseUnits !== null && enteredBaseUnits > 0n ? enteredBaseUnits : null)}
      compact={compact}
      history={toContext.history}
      exit={exit}
      from={from}
      receiveIsMinimum={reviewedPlan !== null}
      sourceBalance={reviewedPlan?.sourceBalanceBaseUnits ?? sourceBalance}
      to={to}
      usdcMint={usdcMint}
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
  const swapBlocker = swapError ?? (phase === 'preparing' ? 'Checking fees…'
    : recovery.blocked ? 'Swap still confirming' : plan === null ? 'Swap unavailable'
      : plan.owner !== owner ? 'Wallet changed' : null);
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
    if (controlsLocked || enteredBaseUnits === null || enteredBaseUnits <= 0n) return;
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

    prepareAbort.current?.abort();
    const controller = new AbortController();
    prepareAbort.current = controller;
    setPhase('preparing');
    setPlan(null);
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
      const next = amountMode === 'max'
        ? await prepareMaximumWalletStablecoinSwap(preparation)
        : await prepareWalletStablecoinSwap({ ...preparation, amountBaseUnits: enteredBaseUnits });
      if (!controller.signal.aborted) setPlan(next);
    } catch (cause) {
      if (!controller.signal.aborted) {
        logSwapFailure('preparation', cause);
        setSwapError(userMessage(cause));
      }
    } finally {
      if (!controller.signal.aborted) setPhase('idle');
    }
  };

  const submit = async (confirmedPlan: WalletStablecoinSwapPlan) => {
    if (submitInFlight.current || swapBlocker !== null || confirmedPlan.owner !== owner) return;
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
    const { market } = side === 'from' ? fromContext : toContext;
    return (
      <SwapTokenSelector
        disabled={controlsLocked}
        label={side === 'from' ? 'Select token to pay' : 'Select token to receive'}
        onOpen={() => { setPickerSide(side); setPickerOpen(true); }}
        selected={typeof market === 'string' || market.imageUrl === null
          ? selected : { ...selected, imageUrl: market.imageUrl }}
      />
    );
  };
  return (
    <View style={styles.container}>
      <SwapTokenPicker
        balanceOf={balanceOf}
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
        note={<SwapTokenContextLine context={fromContext} />}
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
        {estimate !== null ? (
          <Text style={styles.note}>
            {estimate === 'loading' ? 'Getting quote…'
              : estimate === 'unavailable' ? 'Quote unavailable' : 'Estimated receive'}
          </Text>
        ) : null}
        <SwapTokenContextLine context={toContext} />
      </CardField>
      {advisory(true)}
      <ChunkyButton
        disabled={controlsLocked || enteredBaseUnits === null || enteredBaseUnits <= 0n}
        label={recovery.state === 'checking'
          ? 'Checking swap'
          : recovery.state === 'pending'
            ? 'Swap confirming'
            : 'Review'}
        loading={recovery.state === 'checking'}
        onPress={() => void openReview()}
        style={styles.action}
      />
      {enteredBaseUnits === null || enteredBaseUnits <= 0n ? null : (
        <WalletSwapConfirmationDialog
          advisory={confirmationVisible ? advisory(false) : null}
          blocker={swapBlocker}
          estimatedEndingSol={plan === null ? null : formatSol(plan.swap.estimatedEndingSolLamports)}
          expiresAt={plan === null ? null : formatSwapExpiry(plan.expiresAtMs)}
          fee={plan === null ? null : formatSol(plan.swap.feeLamports)}
          loading={phase === 'submitting'}
          maxNotice={plan === null ? null : maxConfirmationNotice(plan)}
          onCancel={() => invalidate(false)}
          onConfirm={() => { if (plan !== null) void submit(plan); }}
          persistentRent={plan === null ? null : optionalSol(plan.swap.persistentRentLamports)}
          receive={reviewReceive(plan, estimate, to)}
          receiveIsMinimum={plan !== null}
          requiredSol={plan === null ? null : formatSol(plan.swap.requiredSolLamports)}
          slippage="0.5%"
          spend={`${formatSwapAmount(plan?.amountBaseUnits ?? enteredBaseUnits, from)} ${from.symbol}`}
          temporaryRent={plan === null ? null : optionalSol(plan.swap.temporaryRentLamports)}
          temporaryRentRefundNote={plan !== null && plan.swap.temporaryRentLamports > 0n
            ? 'Temporary WSOL rent returns to this wallet when the swap closes its temporary account.'
            : null}
          title={`Review ${from.symbol} → ${to.symbol}`}
          visible={confirmationVisible}
        />
      )}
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

function reviewReceive(plan: WalletStablecoinSwapPlan | null, estimate: ReturnType<typeof useWalletSwapQuote>, asset: SwapToken): string {
  const value = plan?.swap.minimumOutputBaseUnits ?? (typeof estimate === 'bigint' ? estimate : null);
  if (value !== null) return `${formatSwapAmount(value, asset)} ${asset.symbol}`;
  return estimate === 'loading' ? 'Getting quote…' : 'Quote unavailable';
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
  note: { ...typography.caption, color: colors.textSecondary },
  receiveRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
});
