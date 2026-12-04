import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { ActionButton } from '@/components/ui/ActionButton';
import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { WithdrawReviewStep } from '@/features/portfolio/components/WithdrawReviewStep';
import {
  WITHDRAW_RADIUS,
  withdrawSheetStyles,
} from '@/features/portfolio/components/withdrawSheetStyles';
import { readAppConfig } from '@/config/appConfig';
import { PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS } from '@/integrations/perps/phoenix/phoenixDeposit';
import {
  fastDepositErrorMessage,
  prepareFastPhoenixDeposit,
  submitFastPhoenixDeposit,
  type FastPhoenixDepositPlan,
} from '@/integrations/perps/phoenix/phoenixFastDeposit';
import { waitForPhoenixDepositCredit } from '@/integrations/perps/phoenix/phoenixDepositSettlement';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import {
  createPrivyMultiAuthorityLegacySigner,
  isPrivyWalletAddress,
} from '@/integrations/privy/privySolanaTransactionAuthority';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { showAppToast } from '@/storage/appToast';
import { colors, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const USDC_DECIMALS = 6;

export function FastPhoenixFundingPanel({
  balances,
  onBalancesChanged,
  onPhoenixRefresh,
  onReviewingChange,
}: {
  readonly balances: WalletBalances | null;
  readonly onBalancesChanged: () => void;
  readonly onPhoenixRefresh: () => void;
  readonly onReviewingChange: (reviewing: boolean) => void;
}) {
  const config = readAppConfig();
  const wallet = useEmbeddedSolanaWallet();
  const session = useTradingSession();
  const [amount, setAmount] = useState('');
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'reviewing' | 'submitting' | 'pending'>(
    'idle',
  );
  const [plan, setPlan] = useState<FastPhoenixDepositPlan | null>(null);
  const controller = useRef<AbortController | null>(null);
  const submitInFlight = useRef(false);
  const prefilledMinimum = useRef(false);
  const preserveAmount = useRef(false);
  const publicUsdc = balances?.mainWallet?.usdcBaseUnits ?? null;
  const stagedUsdc = balances?.tradingWallet?.usdcBaseUnits ?? null;
  const busy = phase !== 'idle';

  useEffect(() => () => controller.current?.abort(), []);
  useLayoutEffect(() => onReviewingChange(plan !== null), [onReviewingChange, plan]);

  // Fill the minimum top-up once, after both balances are available.
  useEffect(() => {
    if (
      prefilledMinimum.current ||
      amount.length > 0 ||
      publicUsdc === null ||
      stagedUsdc === null
    ) return;
    prefilledMinimum.current = true;
    const minimumTopUp = stagedUsdc >= PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS
      ? 0n
      : PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS - stagedUsdc;
    if (minimumTopUp > 0n) setAmount(token(minimumTopUp));
  }, [amount.length, publicUsdc, stagedUsdc]);

  // A fully signed operation can outlive this sheet. Reconcile it on mount and keep checking while its
  // chain/indexing lock exists; the root monitor removes that lock only after Phoenix reflects credit.
  useEffect(() => {
    if (
      !config.ok ||
      session.address === null ||
      session.signer === null ||
      (phase !== 'idle' && phase !== 'pending')
    ) return undefined;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const status = await reconcilePendingTradeAction({
        owner: session.address!,
        provider: 'phoenix',
        rpcUrl: config.value.api.rpcUrl,
        signal: abort.signal,
        signer: session.signer!,
      }).catch(() => 'pending' as const);
      if (abort.signal.aborted) return;
      if (status === 'pending' || status === 'indexing') {
        setPhase('pending');
        timer = setTimeout(() => void poll(), 3_000);
        return;
      }
      if (phase === 'pending') {
        setPlan(null);
        if (!preserveAmount.current) setAmount('');
        preserveAmount.current = false;
        setPhase('idle');
        onBalancesChanged();
        onPhoenixRefresh();
      }
    };
    void poll();
    return () => {
      abort.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [config, onBalancesChanged, onPhoenixRefresh, phase, session.address, session.signer]);

  const prepare = async () => {
    if (
      !config.ok ||
      session.status !== 'ready' ||
      session.address === null ||
      session.mainWalletAddress === null ||
      session.signer === null
    ) {
      showAppToast({ outcome: 'error', message: 'Funding wallets are still loading.' });
      return;
    }

    let baseUnits: bigint;
    try {
      baseUnits = parseAmount(amount, USDC_DECIMALS).baseUnits;
      if (baseUnits <= 0n) throw new Error('invalid');
    } catch {
      showAppToast({ outcome: 'error', message: 'Enter a valid USDC amount.' });
      return;
    }

    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setPhase('preparing');
    try {
      const recovery = await reconcilePendingTradeAction({
        owner: session.address,
        provider: 'phoenix',
        rpcUrl: config.value.api.rpcUrl,
        signal: abort.signal,
        signer: session.signer,
      });
      if (recovery === 'pending' || recovery === 'indexing') {
        setPhase('pending');
        showAppToast({ outcome: 'info', message: 'A Phoenix deposit is still settling.' });
        return;
      }
      const next = await prepareFastPhoenixDeposit({
        amountBaseUnits: baseUnits,
        apiOrigin: config.value.perps.phoenixApiOrigin,
        centralState: config.value.perps.phoenixCentralState,
        mint: config.value.perps.usdcMint,
        programId: config.value.perps.phoenixProgramId,
        publicWalletAddress: session.mainWalletAddress,
        rpcUrl: config.value.api.rpcUrl,
        signal: abort.signal,
        signer: session.signer,
        tradingWalletAddress: session.address,
        vault: config.value.perps.phoenixVault,
      });
      if (abort.signal.aborted) return;
      setPlan(next);
      setPhase('reviewing');
    } catch (cause) {
      if (!abort.signal.aborted) {
        setPhase('idle');
        showAppToast({ outcome: 'error', message: fastDepositErrorMessage(cause) });
      }
    }
  };

  const submit = async (confirmed: FastPhoenixDepositPlan) => {
    if (
      !config.ok ||
      session.signer === null ||
      submitInFlight.current ||
      !isConnected(wallet)
    ) return;
    const publicWallet = wallet.wallets.find((candidate) => candidate.walletIndex === 0);
    if (
      publicWallet === undefined ||
      !isPrivyWalletAddress(confirmed.publicWalletAddress, publicWallet.address)
    ) {
      showAppToast({ outcome: 'error', message: 'The active main wallet changed.' });
      return;
    }

    submitInFlight.current = true;
    const notificationScope = captureInAppNotificationScope();
    const abort = new AbortController();
    controller.current = abort;
    setPhase('submitting');
    let submitted = false;
    try {
      const publicSigner = createPrivyMultiAuthorityLegacySigner({
        address: confirmed.publicWalletAddress,
        coSignerAddress: confirmed.registration?.onboarder ?? confirmed.tradingWalletAddress,
        provider: await publicWallet.getProvider(),
      });
      const result = await submitFastPhoenixDeposit({
        plan: confirmed,
        publicSigner,
        rpcUrl: config.value.api.rpcUrl,
        signal: abort.signal,
        signer: session.signer,
      });
      submitted = true;
      if (confirmed.registration !== null) {
        preserveAmount.current = true;
        setPlan(null);
        if (result.status === 'confirmed') {
          await prepare();
        } else {
          setPhase('pending');
          showAppToast({ outcome: 'info', message: 'Phoenix account setup is pending.' });
        }
        return;
      }
      if (result.status !== 'confirmed') {
        setPhase('pending');
        publishInAppNotification({
          correlations: [{ namespace: 'solana-transaction', value: result.signature }],
          kind: 'funding',
          message: 'Waiting for Solana and Phoenix. Do not deposit again.',
          outcome: 'info',
          scopeToken: notificationScope,
          status: 'submitted',
          title: 'Fast deposit submitted',
        });
        return;
      }

      preserveAmount.current = false;
      setPhase('pending');
      const settlement = await waitForPhoenixDepositCredit({
        account: confirmed.tradingWalletAddress,
        apiOrigin: config.value.perps.phoenixApiOrigin,
        rpcUrl: config.value.api.rpcUrl,
        signal: abort.signal,
        signer: session.signer,
      });
      if (settlement.status !== 'credited') {
        publishInAppNotification({
          correlations: [{ namespace: 'solana-transaction', value: result.signature }],
          kind: 'funding',
          message: 'Transfer confirmed. Phoenix is crediting the balance.',
          outcome: 'info',
          scopeToken: notificationScope,
          status: 'submitted',
          title: 'Fast deposit settling',
        });
        return;
      }

      setAmount('');
      setPlan(null);
      setPhase('idle');
      onBalancesChanged();
      onPhoenixRefresh();
      publishInAppNotification({
        correlations: [{ namespace: 'solana-transaction', value: result.signature }],
        kind: 'funding',
        message: 'USDC is available for trading.',
        outcome: 'success',
        scopeToken: notificationScope,
        status: 'settled',
        title: 'Fast deposit credited',
      });
    } catch (cause) {
      if (!abort.signal.aborted) {
        setPhase(submitted ? 'pending' : 'reviewing');
        showAppToast({ outcome: 'error', message: fastDepositErrorMessage(cause) });
      }
    } finally {
      submitInFlight.current = false;
    }
  };

  if (plan !== null) {
    return (
      <WithdrawReviewStep
        confirming={phase === 'submitting' || phase === 'pending'}
        headline={plan.registration === null ? `${token(plan.amountBaseUnits)} USDC` : 'Set up trading'}
        note={plan.registration === null
          ? 'This transfer is public on Solana.'
          : 'Review the USDC transfer once account setup confirms.'}
        onBack={() => {
          controller.current?.abort();
          setPlan(null);
          setPhase('idle');
        }}
        onConfirm={() => void submit(plan)}
        rows={[
          ...(plan.registration === null ? [
            { label: 'From available funds', value: `${token(plan.publicTransferBaseUnits)} USDC` },
            ...(plan.stagedUsdcBaseUnits > 0n
              ? [{ label: 'Already set aside', value: `${token(plan.stagedUsdcBaseUnits)} USDC` }]
              : []),
            { label: 'To', value: 'Phoenix trading balance' },
          ] : [{ label: 'Venue', value: 'Phoenix' }]),
          { label: 'Network fee', value: `${sol(plan.feeLamports)} SOL` },
          ...(plan.rentLamports > 0n
            ? [{ label: 'Account rent', value: `${sol(plan.rentLamports)} SOL` }]
            : []),
        ]}
        slideLabel={plan.registration === null ? 'Slide to deposit' : 'Slide to set up'}
        title={plan.registration === null ? 'Review deposit' : 'Review account setup'}
        workingLabel={plan.registration === null ? 'Depositing' : 'Setting up'}
      />
    );
  }

  return (
    <View style={styles.panel}>
      <View style={styles.field}>
        <View style={styles.fieldHead}>
          <Text style={styles.label}>Amount</Text>
          {publicUsdc === null ? null : (
            <Text style={styles.available}>
              {token(publicUsdc)} USDC available
            </Text>
          )}
        </View>
        <View style={styles.row}>
          <TextInput
            accessibilityLabel="USDC deposit amount"
            editable={!busy}
            inputMode="decimal"
            onChangeText={setAmount}
            placeholder="1.00"
            placeholderTextColor={colors.textMuted}
            style={[withdrawSheetStyles.input, styles.input]}
            value={amount}
          />
          <ActionButton
            disabled={busy || publicUsdc === null}
            label="Max"
            onPress={() => {
              if (publicUsdc !== null) setAmount(token(publicUsdc));
            }}
            radius={WITHDRAW_RADIUS}
            tone="neutral"
          />
        </View>
        <Text style={styles.hint}>
          {stagedUsdc === null
            ? 'Checking balances'
            : stagedUsdc >= PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS
              ? 'Your trading funds cover the 1 USDC minimum'
              : `Minimum top-up ${token(
                PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS - stagedUsdc,
              )} USDC`}
        </Text>
      </View>
      <ActionButton
        disabled={busy || publicUsdc === null || stagedUsdc === null}
        label={phase === 'preparing'
          ? 'Checking deposit'
          : phase === 'pending'
            ? 'Phoenix crediting funds'
            : 'Review deposit'}
        loading={phase === 'preparing' || phase === 'pending'}
        onPress={() => void prepare()}
      />
    </View>
  );
}

function token(baseUnits: bigint): string {
  return formatAmount(amountFromBaseUnits(baseUnits, USDC_DECIMALS));
}

function sol(lamports: bigint): string {
  return formatAmount(amountFromBaseUnits(lamports, 9));
}

const styles = StyleSheet.create({
  panel: { gap: spacing.md },
  field: { gap: spacing.xs },
  fieldHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  label: { ...typography.label, color: colors.textSecondary },
  available: {
    ...typography.caption,
    flexShrink: 1,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  row: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.xs },
  input: { flex: 1, minWidth: 0 },
  hint: { ...typography.caption, color: colors.textMuted },
});
