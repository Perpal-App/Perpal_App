import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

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
import { SegmentedField } from '@/features/portfolio/components/cardForm/SegmentedField';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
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
  swapAssetDecimals,
  type SwapAsset,
  type WalletStablecoinSwapPlan,
  type WalletSwapScope,
} from '@/integrations/solana/walletStablecoinSwap';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { toastReason } from '@/storage/appToast';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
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
        toast: `${confirmed ? 'Swapped to' : 'Swapping to'} ${confirmedPlan.to}`,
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

  // Logos only from the wallet's token metadata read (Helius DAS), cached there and by expo-image.
  const logoOf = (asset: SwapAsset): string | null => {
    const mint = asset === 'SOL' ? NATIVE_MINT.toBase58() : config.ok ? config.value.perps.usdcMint : null;
    return mint === null ? null : balances?.tokenMetadata.get(mint)?.imageUrl ?? null;
  };
  return (
    <View style={styles.container}>
      <SegmentedField
        disabled={controlsLocked}
        label="Wallet"
        onSelect={selectScope}
        options={(['main', 'trading'] as const).map((id) => ({ id, label: walletLabel(id) }))}
        selected={scope}
      />
      <AmountField
        accessibilityLabel={`Amount of ${from} to swap`}
        available={sourceBalance === null ? null : `Available ${shortBalance(sourceBalance, swapAssetDecimals(from))} ${from}`}
        decimals={swapAssetDecimals(from)}
        availableWarning={amountExceedsBalance}
        editable={!controlsLocked}
        label="You pay"
        maxDisabled={controlsLocked || sourceBalance === null || sourceBalance === 0n}
        onChange={(value) => {
          invalidate();
          setAmount(value);
        }}
        onMax={fillMaximum}
        token={(
          <SwapTokenToggle
            disabled={controlsLocked}
            from={from}
            logoUrl={logoOf(from)}
            onToggle={() => selectFrom(to)}
          />
        )}
        value={amount}
      />
      <CardField label="You receive">
        <View accessibilityLiveRegion="polite" style={styles.receiveRow}>
          <TokenLogo size={RECEIVE_LOGO_SIZE} url={logoOf(to)} />
          <RollingText
            style={[styles.receive, receiveAmount === null && styles.receivePending]}
            text={receiveAmount === null ? `${estimate === null ? '0' : '—'} ${to}` : `${formatSwapAmount(receiveAmount, to)} ${to}`}
          />
        </View>
        {estimate !== null ? (
          <Text style={styles.note}>
            {estimate === 'loading' ? 'Getting quote…'
              : estimate === 'unavailable' ? 'Quote unavailable' : 'Estimated receive'}
          </Text>
        ) : null}
      </CardField>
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
  return toastReason(cause, 'Swap failed. Try again.');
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

/**
 * The token being paid, as a chip beside the amount: tapping it swaps direction (USDC to SOL, or
 * SOL to USDC), the convention in swap screens. A white pill like the field's other chips.
 */
function SwapTokenToggle({
  disabled,
  from,
  logoUrl,
  onToggle,
}: {
  readonly disabled: boolean;
  readonly from: SwapAsset;
  readonly logoUrl: string | null;
  readonly onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityHint={`Switches to paying with ${from === 'USDC' ? 'SOL' : 'USDC'}`}
      accessibilityLabel={`Paying with ${from}`}
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={4}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.token,
        logoUrl !== null && styles.tokenWithLogo,
        pressed && styles.tokenPressed,
        disabled && styles.disabled,
      ]}
    >
      <TokenLogo size={TOKEN_CHIP_LOGO_SIZE} url={logoUrl} />
      <Text style={styles.tokenLabel}>{from}</Text>
      <Svg height={14} viewBox="0 0 24 24" width={14}>
        <Path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" fill="none" stroke={colors.textMuted} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} />
      </Svg>
    </Pressable>
  );
}

const TOKEN_CHIP_LOGO_SIZE = 24;
const RECEIVE_LOGO_SIZE = 32;

const styles = StyleSheet.create({
  // Fields close as one group; the action gets the wider gap above it.
  container: { gap: spacing.xs },
  action: { marginTop: spacing.sm },
  // The figure the swap returns, in the entry figure's role so both amounts read alike.
  receive: { ...typography.amountEntry, color: colors.textPrimary, includeFontPadding: false },
  receivePending: { color: colors.textMuted },
  note: { ...typography.caption, color: colors.textSecondary },
  token: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  // 24 in a 40 pill, 8 from its edge: the logo and the chip's end share a centre.
  tokenWithLogo: { gap: spacing.xs, paddingLeft: spacing.xs },
  tokenPressed: { backgroundColor: light.chipPressedFill },
  receiveRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  disabled: { opacity: 0.4 },
  tokenLabel: { ...typography.label, color: colors.textPrimary },
});
