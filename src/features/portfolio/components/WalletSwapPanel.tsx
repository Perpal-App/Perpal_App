import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { ActionButton } from '@/components/ui/ActionButton';
import { Button } from '@/components/ui/Button';
import { StatusRow } from '@/components/ui/StatusRow';
import { readAppConfig } from '@/config/appConfig';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { BuyExitCheck } from '@/features/portfolio/components/BuyExitCheck';
import { WalletSwapConfirmationDialog } from '@/features/portfolio/components/WalletSwapConfirmationDialog';
import { useBuyExitCheck } from '@/features/portfolio/hooks/useBuyExitCheck';
import { useWalletSwapQuote } from '@/features/portfolio/hooks/useWalletSwapQuote';
import { useWalletSwapRecovery } from '@/features/portfolio/hooks/useWalletSwapRecovery';
import {
  formatSol,
  formatSwapAmount,
  formatSwapExpiry,
  maxConfirmationNotice,
  optionalSol,
  parseSwapInput,
  walletLabel,
} from '@/features/portfolio/components/walletSwapPresentation';
import {
  createPrivyVersionedTransactionAuthority,
  isPrivyWalletAddress,
} from '@/integrations/privy/privySolanaTransactionAuthority';
import {
  prepareMaximumWalletStablecoinSwap,
  prepareWalletStablecoinSwap,
  submitWalletStablecoinSwap,
  type SwapAsset,
  type WalletStablecoinSwapPlan,
  type WalletSwapScope,
} from '@/integrations/solana/walletStablecoinSwap';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

export function WalletSwapPanel({
  balances,
  initialScope = 'main',
  onBalancesChanged,
}: {
  readonly balances: WalletBalances | null;
  readonly initialScope?: WalletSwapScope;
  readonly onBalancesChanged: () => void;
}) {
  const config = readAppConfig();
  const embeddedWallet = useEmbeddedSolanaWallet();
  const session = useTradingSession();
  const [scope, setScope] = useState<WalletSwapScope>(initialScope);
  const [from, setFrom] = useState<SwapAsset>('USDC');
  const [amount, setAmount] = useState('');
  const [amountMode, setAmountMode] = useState<'exact' | 'max'>('exact');
  const [plan, setPlan] = useState<WalletStablecoinSwapPlan | null>(null);
  const [confirmationVisible, setConfirmationVisible] = useState(false);
  const [swapError, setSwapError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'submitting'>('idle');
  const prepareAbort = useRef<AbortController | null>(null);
  const submitInFlight = useRef(false);
  const to: SwapAsset = from === 'USDC' ? 'SOL' : 'USDC';
  const owner = scope === 'main' ? session.mainWalletAddress : session.address;
  const buyPlan = plan?.from === 'USDC' && plan.owner === owner ? plan : null;
  const buyExitData = useBuyExitCheck(config.ok ? config.value.api.origin : null, buyPlan, session.signer);
  const advisory = buyPlan === null ? null : <BuyExitCheck data={buyExitData} swap={buyPlan} />;
  const walletBalance = (scope === 'main'
    ? balances?.mainWallet
    : balances?.tradingWallet) ?? null;
  const sourceBalance = walletBalance === null
    ? null
    : from === 'USDC'
      ? walletBalance.usdcBaseUnits
      : walletBalance.solLamports;
  const enteredBaseUnits = parseSwapInput(amount, from);
  const estimate = useWalletSwapQuote(
    config.ok ? config.value.api.origin : null, from, enteredBaseUnits, session.signer,
  );
  const receiveAmount = typeof estimate === 'bigint' ? estimate : null;
  const amountExceedsBalance = sourceBalance !== null &&
    enteredBaseUnits !== null && enteredBaseUnits > sourceBalance;
  const recovery = useWalletSwapRecovery({
    onBalancesChanged,
    owner,
    rpcUrl: config.ok ? config.value.api.rpcUrl : null,
    signer: session.signer,
    walletLabel: walletLabel(scope),
  });
  const controlsLocked = confirmationVisible || phase !== 'idle' || recovery.blocked;
  const swapBlocker = swapError ?? (phase === 'preparing' ? 'Checking fees…'
    : recovery.blocked ? 'Swap still confirming' : plan === null ? 'Swap unavailable'
      : plan.owner !== owner ? 'Wallet changed' : null);
  const invalidate = useCallback((resetAmountMode = true) => {
    prepareAbort.current?.abort();
    setConfirmationVisible(false);
    setPlan(null);
    setSwapError(null);
    if (resetAmountMode) setAmountMode('exact');
    setPhase('idle');
  }, []);

  useEffect(() => () => prepareAbort.current?.abort(), []);

  const selectScope = (next: WalletSwapScope) => {
    if (next === scope) return;
    invalidate();
    setScope(next);
    setAmount('');
  };

  const selectFrom = (next: SwapAsset) => {
    if (next === from) return;
    invalidate();
    setFrom(next);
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
      setSwapError(`Not enough ${from}`);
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
        owner,
        requestSigner: session.signer,
        rpcUrl: config.value.api.rpcUrl,
        scope,
        signal: controller.signal,
        swapBuildUrl: config.value.api.swapBuildUrl,
        usdcMint: config.value.perps.usdcMint,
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
      const transactionAuthority = confirmedPlan.scope === 'main'
        ? await publicTransactionAuthority(
            confirmedPlan.owner,
            embeddedWallet,
          )
        : undefined;
      const result = await submitWalletStablecoinSwap({
        plan: confirmedPlan,
        requestSigner: session.signer,
        rpcUrl: config.value.api.rpcUrl,
        ...(transactionAuthority === undefined ? {} : { transactionAuthority }),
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
        message: `${formatSwapAmount(confirmedPlan.amountBaseUnits, confirmedPlan.from)} ${confirmedPlan.from} → ${confirmedPlan.to}.`,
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

  return (
    <View style={styles.container}>

      <View style={styles.controlBlock}>
        <Text style={styles.fieldLabel}>Spend from</Text>
        <View accessibilityRole="radiogroup" style={styles.selector}>
          {(['main', 'trading'] as const).map((value) => (
            <ActionButton
              disabled={controlsLocked}
              key={value}
              label={walletLabel(value)}
              onPress={() => selectScope(value)}
              selected={scope === value}
              style={styles.selectorButton}
              tone={scope === value ? 'accent' : 'neutral'}
            />
          ))}
        </View>
      </View>

      <View style={styles.controlBlock}>
        <Text style={styles.fieldLabel}>From</Text>
        <View accessibilityRole="radiogroup" style={styles.selector}>
          {(['USDC', 'SOL'] as const).map((symbol) => (
            <ActionButton
              disabled={controlsLocked}
              key={symbol}
              label={symbol}
              onPress={() => selectFrom(symbol)}
              selected={from === symbol}
              style={styles.selectorButton}
              tone={from === symbol ? 'accent' : 'neutral'}
            />
          ))}
        </View>
      </View>

      <View style={styles.amountBlock}>
        <View style={styles.amountHeader}>
          <Text style={styles.fieldLabel}>You pay</Text>
          {sourceBalance === null ? (
            <SkeletonText align="right" role="caption" width={128} />
          ) : (
            <Text style={styles.balance}>
              Available {formatSwapAmount(sourceBalance, from)} {from}
            </Text>
          )}
        </View>
        <View style={styles.inputRow}>
          <TextInput
            accessibilityLabel={`Amount of ${from} to swap`}
            editable={!controlsLocked}
            keyboardType="decimal-pad"
            onChangeText={(value) => {
              invalidate();
              setAmount(value);
            }}
            placeholder="0"
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.accentSoft}
            style={styles.input}
            value={amount}
          />
          <Text style={styles.symbol}>{from}</Text>
          <ActionButton
            disabled={controlsLocked || sourceBalance === null || sourceBalance === 0n}
            label="Max"
            onPress={fillMaximum}
            style={styles.max}
            tone="neutral"
          />
        </View>
      </View>

      {amountExceedsBalance ? (
        <Text accessibilityLiveRegion="polite" style={styles.warning}>
          Available: {sourceBalance === null ? 'Loading' : formatSwapAmount(sourceBalance, from)} {from}
        </Text>
      ) : null}

      <StatusRow
        label={estimate === null ? 'You receive' : 'Estimated receive'}
        value={receiveAmount !== null
          ? `${formatSwapAmount(receiveAmount, to)} ${to}`
          : estimate === 'loading' ? 'Getting quote…' : estimate === 'unavailable' ? 'Quote unavailable' : to}
      />

      <Button
        disabled={controlsLocked || enteredBaseUnits === null || enteredBaseUnits <= 0n}
        label={recovery.state === 'checking'
          ? 'Checking swap'
          : recovery.state === 'pending'
            ? 'Swap confirming'
            : 'Review'}
        loading={recovery.state === 'checking'}
        onPress={() => void openReview()}
      />

      {enteredBaseUnits === null || enteredBaseUnits <= 0n ? null : (
        <WalletSwapConfirmationDialog
          advisory={advisory}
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
          spend={`${formatSwapAmount(plan?.amountBaseUnits ?? enteredBaseUnits, from)} ${from}`}
          temporaryRent={plan === null ? null : optionalSol(plan.swap.temporaryRentLamports)}
          temporaryRentRefundNote={plan !== null && plan.swap.temporaryRentLamports > 0n
            ? 'Temporary WSOL rent returns to this wallet when the swap closes its temporary account.'
            : null}
          title={`Review ${from} → ${to}`}
          visible={confirmationVisible}
          wallet={walletLabel(scope)}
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
  return cause instanceof Error && cause.message.length > 0 && cause.message.length <= 30
    ? cause.message : 'Swap failed. Try again.';
}

function reviewReceive(plan: WalletStablecoinSwapPlan | null, estimate: ReturnType<typeof useWalletSwapQuote>, asset: SwapAsset): string {
  const value = plan?.swap.minimumOutputBaseUnits ?? (typeof estimate === 'bigint' ? estimate : null);
  if (value !== null) return `${formatSwapAmount(value, asset)} ${asset}`;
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
  container: { gap: spacing.md },
  controlBlock: { gap: spacing.xs },
  selector: { flexDirection: 'row', gap: spacing.sm },
  selectorButton: { flex: 1 },
  amountBlock: { gap: spacing.xs },
  amountHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  fieldLabel: { ...typography.label, color: colors.textSecondary },
  balance: { ...typography.caption, color: colors.textMuted, textAlign: 'right', flexShrink: 1 },
  inputRow: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
    paddingHorizontal: spacing.md,
  },
  input: { ...typography.heading, color: colors.textPrimary, flex: 1, paddingVertical: spacing.sm },
  symbol: { ...typography.label, color: colors.textSecondary },
  max: { minWidth: 64 },
  warning: { ...typography.caption, color: colors.negative },
});
