import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { readAppConfig } from '@/config/appConfig';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { ActionCard, useActionCardLock } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { FitText } from '@/components/ui/FitText';
import { amountFromBaseUnits, formatAmount, type Amount } from '@/domain/money/amount';
import { ProtectionEditor } from '@/features/trade/components/orderTicket/ProtectionEditor';
import type { PositionBasis } from '@/features/trade/components/orderTicket/protectionMath';
import { PhoenixCommandPendingError } from '@/integrations/perps/phoenix/phoenixOrderLifecycle';
import {
  quotePhoenixPositionProtection, readPhoenixPositionProtection, submitPhoenixPositionProtection,
} from '@/integrations/perps/phoenix/phoenixPositionProtection';
import { refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { EMPTY_PHOENIX_PROTECTION, type PhoenixProtectionPrices } from '@/integrations/perps/phoenix/phoenixProtectionInstructions';
import { showAppToast, toastReason } from '@/storage/appToast';
import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { useHoldTabBar } from '@/navigation/tabs/tabBarHold';
import { rememberPositionProtection, usePositionProtection } from '@/features/trade/hooks/usePositionProtection';
import { formatPositionPrice } from '@/features/trade/components/positionText';
import { positionFigures } from '@/domain/portfolio/positionFigures';
import { dp, textCap } from '@/theme/density';

/** What the card that opened the editor knows about the position's market at that moment. */
export type ProtectionMarket = {
  readonly leverage: number | null;
  readonly mark: Amount | null;
  /** The market's price step, or empty while the catalog does not have it (no targets then). */
  readonly tickSize: string;
};
type Selected = { readonly account: string; readonly market: ProtectionMarket; readonly position: PhoenixPosition };

const EditProtection = createContext<((position: PhoenixPosition, market: ProtectionMarket) => void) | null>(null);
export function useEditPhoenixProtection() { return useContext(EditProtection); }

export function PhoenixProtectionHost({ children }: { readonly children: ReactNode }) {
  const { mainWalletAddress } = useTradingSession();
  const [selected, setSelected] = useState<Selected | null>(null);
  const retained = useRetainedValue(selected);
  const shown = retained?.account === mainWalletAddress ? retained : null;
  const close = () => setSelected(null);
  // The floating tab bar steps away while the card is up, so it never covers the fields or the action.
  useHoldTabBar(selected !== null);
  const open = useCallback((next: PhoenixPosition, market: ProtectionMarket) => {
    if (mainWalletAddress !== null) setSelected({ account: mainWalletAddress, market, position: next });
  }, [mainWalletAddress]);
  return (
    <EditProtection.Provider value={open}>
      <View style={styles.host}>
        {children}
        <ActionCard accessibilityLabel="Position TP/SL" onClose={close} visible={selected?.account === mainWalletAddress}>
          {shown === null ? null : (
            <ProtectionPanel
              key={`${shown.position.subaccountIndex}:${shown.position.symbol}:${shown.position.positionSequenceNumber}`}
              market={shown.market}
              onClose={close}
              position={shown.position}
            />
          )}
        </ActionCard>
      </View>
    </EditProtection.Provider>
  );
}

/**
 * The position's TP/SL, open on the frame of the tap: the editor is drawn at once with what the card
 * already shows (or empty), and the venue is read behind it. Only the action waits for that read, holding
 * its place with the loader, so nothing on the card moves when it lands. The editor is the ticket's: one-tap
 * targets as the return on the position's margin, the exact price under them, and the estimated result
 * rolling in on a green or red key.
 */
function ProtectionPanel({ market, onClose, position }: {
  readonly market: ProtectionMarket;
  readonly onClose: () => void;
  readonly position: PhoenixPosition;
}) {
  const cached = usePositionProtection(position);
  const config = readAppConfig();
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const rpcUrl = config.ok ? config.value.api.rpcUrl : '';
  const { mainWalletAddress: account, signer, phoenixSigner } = useTradingSession();
  const [original, setOriginal] = useState<Awaited<ReturnType<typeof readPhoenixPositionProtection>>['state'] | null>(null);
  const [prices, setPrices] = useState<PhoenixProtectionPrices>(() => cached ?? EMPTY_PHOENIX_PROTECTION);
  // Once the reader has typed or tapped, the venue's answer no longer overwrites the fields.
  const touched = useRef(false);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  useActionCardLock(saving);

  useEffect(() => {
    setOriginal(null);
    setStatus(null);
    if (account === null || signer === null || !apiOrigin || !rpcUrl) {
      setStatus('Wallet unavailable.');
      showAppToast({ outcome: 'error', message: 'Wallet unavailable.' });
      return;
    }
    const abort = new AbortController();
    void readPhoenixPositionProtection({ account, apiOrigin, rpcUrl, signer, position, signal: abort.signal })
      .then(({ state }) => {
        if (abort.signal.aborted) return;
        setOriginal(state);
        if (!touched.current) setPrices(state.prices);
        rememberPositionProtection(account, position, state.prices);
      })
      .catch((cause: unknown) => {
        if (abort.signal.aborted) return;
        // Said once, in a toast; the card keeps only the editor and its action.
        setStatus(toastReason(cause, 'TP/SL unavailable.'));
        showAppToast({ outcome: 'error', message: toastReason(cause, 'TP/SL unavailable.') });
      });
    return () => { abort.abort(); request.current?.abort(); };
  }, [account, apiOrigin, position, rpcUrl, signer]);

  const baseline = original?.prices ?? cached ?? EMPTY_PHOENIX_PROTECTION;
  const changed = prices.takeProfit !== baseline.takeProfit || prices.stopLoss !== baseline.stopLoss;
  const loading = original === null && status === null;
  // Done saves what is on the card straight away, with no review step: nothing changed just closes it, and
  // the fee, any failure and the result are all said in toasts.
  const done = async () => {
    if (!changed) { onClose(); return; }
    if (original === null) {
      if (status !== null) showAppToast({ outcome: 'error', message: status });
      return;
    }
    if (account === null || signer === null || request.current !== null) return;
    const abort = new AbortController();
    request.current = abort;
    const input = { account, apiOrigin, rpcUrl, signer, position, signal: abort.signal };
    setSaving(true);
    try {
      const quote = await quotePhoenixPositionProtection(input, prices, original.revision);
      const remove = quote.prices.takeProfit === '' && quote.prices.stopLoss === '';
      const cost = quote.feeLamports + quote.rentLamports;
      const fee = `${formatAmount(amountFromBaseUnits(cost, 9))} SOL ${quote.rentLamports === 0n ? 'fee' : 'fee and rent'}`;
      await submitPhoenixPositionProtection({ ...input, expectedRevision: original.revision, publicSigner: phoenixSigner, quote });
      if (!abort.signal.aborted) {
        void refreshPhoenixPortfolioSnapshot({ account, apiOrigin, forceNetwork: true }).catch(() => undefined);
        // Every card showing this position switches to what was just set, and its action to Edit.
        rememberPositionProtection(account, position, quote.prices);
        showAppToast({ outcome: 'success', message: `${remove ? 'TP/SL removed' : 'TP/SL set'} · ${fee}` });
        onClose();
      }
    } catch (cause) {
      if (!abort.signal.aborted && cause instanceof PhoenixCommandPendingError) {
        showAppToast({ outcome: 'info', message: 'TP/SL confirming…' });
        onClose();
      } else if (!abort.signal.aborted) {
        showAppToast({ outcome: 'error', message: toastReason(cause, 'Couldn’t update TP/SL.') });
      }
    } finally {
      request.current = null;
      if (!abort.signal.aborted) setSaving(false);
    }
  };

  const figures = positionFigures(position, market.mark, market.leverage);
  const basis: PositionBasis | null = figures === null ? null : {
    kind: 'position',
    entry: figures.entryPrice,
    entryValue: figures.entryValue,
    margin: figures.marginUsed,
    mark: market.mark,
    side: position.side,
    tickSize: market.tickSize,
  };
  const key = position.side === 'long' ? light.filterKey.green : light.filterKey.red;
  const meta = [
    figures === null || figures.leverage === null ? null : `${figures.leverage}×`,
    position.marginMode === 'isolated' ? `Position ${position.subaccountIndex}` : null,
    figures === null ? null : `Entry ${formatPositionPrice(figures.entryPrice, null)}`,
  ].filter(Boolean).join(' · ');
  return (
    <View style={styles.form}>
      {/* What is being protected: the bullseye, the market, and under it the side on its key, the
          leverage and the entry the targets are measured from. */}
      <View style={styles.header}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name="bullseye" size={HEADER_ICON} />
        </View>
        <View style={styles.headerCopy}>
          <Text accessibilityRole="header" style={styles.title}>{`${position.symbol} TP & SL`}</Text>
          <View style={styles.metaRow}>
            <View style={[styles.sideKey, { backgroundColor: key.fill }]}>
              <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={[styles.sideText, { color: key.ink }]}>
                {position.side === 'long' ? 'Long' : 'Short'}
              </Text>
            </View>
            {meta === '' ? null : (
              <FitText containerStyle={styles.metaBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.meta}>
                {meta}
              </FitText>
            )}
          </View>
        </View>
      </View>
      {basis === null ? null : (
        <View style={styles.panel}>
          <ProtectionEditor
            basis={basis}
            editable={!saving}
            onChange={(next) => { touched.current = true; setPrices(next); }}
            prices={prices}
          />
        </View>
      )}
      <ChunkyButton
        accessibilityHint={changed ? 'Saves your take-profit and stop-loss prices' : 'Closes this card'}
        disabled={changed && loading}
        label="Done"
        loading={saving || (changed && loading)}
        onPress={() => void done()}
        variant="primary"
      />
    </View>
  );
}

const HEADER_ICON = dp(40);

const styles = StyleSheet.create({
  host: { flex: 1 },
  form: { gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  // Poppins Bold 20, 16.9:1 on the card.
  title: { ...typography.navTitle, color: colors.textPrimary },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // The side on the filter keys' green or red, as on the position card: ink 5.4:1 on its fill.
  sideKey: { flexShrink: 0, paddingHorizontal: spacing.xs, paddingVertical: 1, borderRadius: radii.pill },
  sideText: typography.positionStatLabel,
  // The leverage and entry are figures: the line takes the rest of the row and scales rather than cut.
  metaBox: { flex: 1, alignSelf: 'center' },
  // 14 in the secondary ink, 7.9:1 on the card.
  meta: { ...typography.bodyCompact, color: colors.textSecondary },
  // The ticket's open option card: the grey field the editor's white price fields and pills sit on.
  panel: {
    padding: spacing.md,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
});
