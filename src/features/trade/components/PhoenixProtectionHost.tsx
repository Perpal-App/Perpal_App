import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { readAppConfig } from '@/config/appConfig';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { ActionCard, useActionCardLock } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { askConfirm } from '@/components/ui/ConfirmQuestion';
import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { ProtectionPriceFields } from '@/features/trade/components/orderTicket/ProtectionPriceFields';
import { PhoenixCommandPendingError } from '@/integrations/perps/phoenix/phoenixOrderLifecycle';
import {
  quotePhoenixPositionProtection, readPhoenixPositionProtection, submitPhoenixPositionProtection,
} from '@/integrations/perps/phoenix/phoenixPositionProtection';
import { refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { EMPTY_PHOENIX_PROTECTION, type PhoenixProtectionPrices } from '@/integrations/perps/phoenix/phoenixProtectionInstructions';
import { showAppToast, toastReason } from '@/storage/appToast';
import { colors, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const EditProtection = createContext<((position: PhoenixPosition) => void) | null>(null);
export function useEditPhoenixProtection() { return useContext(EditProtection); }

export function PhoenixProtectionHost({ children }: { readonly children: ReactNode }) {
  const { mainWalletAddress } = useTradingSession();
  const [selected, setSelected] = useState<{ readonly account: string; readonly position: PhoenixPosition } | null>(null);
  const retained = useRetainedValue(selected);
  const position = retained?.account === mainWalletAddress ? retained.position : null;
  const close = () => setSelected(null);
  const open = useCallback((next: PhoenixPosition) => {
    if (mainWalletAddress !== null) setSelected({ account: mainWalletAddress, position: next });
  }, [mainWalletAddress]);
  return (
    <EditProtection.Provider value={open}>
      <View style={styles.host}>
        {children}
        <ActionCard accessibilityLabel="Position TP/SL" onClose={close} visible={selected?.account === mainWalletAddress}>
          {position === null ? null : (
            <ProtectionPanel
              key={`${position.subaccountIndex}:${position.symbol}:${position.positionSequenceNumber}`}
              onClose={close}
              position={position}
            />
          )}
        </ActionCard>
      </View>
    </EditProtection.Provider>
  );
}

function ProtectionPanel({ onClose, position }: { readonly onClose: () => void; readonly position: PhoenixPosition }) {
  const config = readAppConfig();
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const rpcUrl = config.ok ? config.value.api.rpcUrl : '';
  const { mainWalletAddress: account, signer, phoenixSigner } = useTradingSession();
  const [original, setOriginal] = useState<Awaited<ReturnType<typeof readPhoenixPositionProtection>>['state'] | null>(null);
  const [prices, setPrices] = useState<PhoenixProtectionPrices>(EMPTY_PHOENIX_PROTECTION);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  useActionCardLock(saving);

  useEffect(() => {
    setOriginal(null);
    setStatus(null);
    if (account === null || signer === null || !apiOrigin || !rpcUrl) {
      setStatus('Wallet unavailable.');
      return;
    }
    const abort = new AbortController();
    void readPhoenixPositionProtection({ account, apiOrigin, rpcUrl, signer, position, signal: abort.signal })
      .then(({ state }) => {
        if (abort.signal.aborted) return;
        setOriginal(state);
        setPrices(state.prices);
      })
      .catch((cause: unknown) => {
        if (!abort.signal.aborted) setStatus(toastReason(cause, 'TP/SL unavailable.'));
      });
    return () => { abort.abort(); request.current?.abort(); };
  }, [account, apiOrigin, position, rpcUrl, signer]);

  const name = `${position.symbol} ${position.side}${position.marginMode === 'isolated' ? ` · Position ${position.subaccountIndex}` : ''}`;
  const changed = original !== null && (prices.takeProfit !== original.prices.takeProfit || prices.stopLoss !== original.prices.stopLoss);
  const review = async () => {
    if (original === null || account === null || signer === null || request.current !== null || !changed) return;
    const abort = new AbortController();
    request.current = abort;
    const input = { account, apiOrigin, rpcUrl, signer, position, signal: abort.signal };
    setSaving(true);
    setStatus(null);
    try {
      const quote = await quotePhoenixPositionProtection(input, prices, original.revision);
      const sol = (lamports: bigint) => `${formatAmount(amountFromBaseUnits(lamports, 9))} SOL`;
      const remove = quote.prices.takeProfit === '' && quote.prices.stopLoss === '';
      if (!await askConfirm({
        title: name,
        rows: [
          { label: 'Take-profit trigger', value: quote.prices.takeProfit ? `$${quote.prices.takeProfit}` : 'Off' },
          { label: 'Stop-loss trigger', value: quote.prices.stopLoss ? `$${quote.prices.stopLoss}` : 'Off' },
          ...(quote.stopLossLimit === null ? [] : [{ label: 'Stop-loss price limit', value: `$${quote.stopLossLimit}` }]),
          { label: 'Network fee', value: sol(quote.feeLamports) },
          ...(quote.rentLamports === 0n ? [] : [{ label: 'Account rent', value: sol(quote.rentLamports) }]),
        ],
        confirm: { label: remove ? 'Remove TP/SL' : 'Save TP/SL', enabled: true },
      }, abort.signal)) return;
      await submitPhoenixPositionProtection({ ...input, expectedRevision: original.revision, publicSigner: phoenixSigner, quote });
      if (!abort.signal.aborted) {
        void refreshPhoenixPortfolioSnapshot({ account, apiOrigin, forceNetwork: true }).catch(() => undefined);
        showAppToast({ outcome: 'success', message: 'TP/SL updated.' });
        onClose();
      }
    } catch (cause) {
      if (!abort.signal.aborted && cause instanceof PhoenixCommandPendingError) {
        showAppToast({ outcome: 'info', message: 'TP/SL confirming…' });
        onClose();
      } else if (!abort.signal.aborted) {
        setStatus(toastReason(cause, 'Couldn’t update TP/SL.'));
        showAppToast({ outcome: 'error', message: toastReason(cause, 'Couldn’t update TP/SL.') });
      }
    } finally {
      request.current = null;
      if (!abort.signal.aborted) setSaving(false);
    }
  };

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>{name}</Text>
      {original === null ? (
        <Text accessibilityLiveRegion="polite" style={styles.detail}>{status ?? 'Loading TP/SL…'}</Text>
      ) : (
        <>
          <ProtectionPriceFields editable={!saving} onChange={setPrices} prices={prices} />
          {status === null ? null : <Text accessibilityLiveRegion="polite" style={styles.detail}>{status}</Text>}
          <ChunkyButton disabled={!changed} label="Review TP/SL" loading={saving} onPress={() => void review()} variant="primary" />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
  form: { gap: spacing.sm },
  title: { ...typography.heading, color: colors.textPrimary },
  detail: { ...typography.bodyCompact, color: colors.textSecondary },
});
