import { NATIVE_MINT } from '@solana/spl-token';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { SearchField } from '@/components/ui/SearchField';
import { readAppConfig } from '@/config/appConfig';
import { useSearchTokens } from '@/features/home/tokenSearch';
import { CardField, RollingAmountInput, SegmentedField, cardFieldStyles } from '@/features/portfolio/fields';
import { GatewayError } from '@/integrations/api/gatewayClient';
import { readAlertQuote, writePriceAlert } from '@/integrations/price-alerts/client';
import {
  ALERT_DECIMALS, REFERENCE_ASSETS, alertAssetKey, alertAssetName, alertAssetSymbol, meetsAlertTarget,
  normalizedAlertTarget, type AlertAsset, type AlertDirection, type AlertQuote, type PriceAlert,
} from '@/integrations/price-alerts/protocol';
import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';
import { closeActionCard } from '@/storage/actionCard';
import { showAppToast } from '@/storage/appToast';
import { setSpotBookmark } from '@/storage/marketBookmarks';
import { colors, layout, light, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { priceAlertTitle, usdAlertPrice } from './alertDisplay';
import { usePriceAlerts } from './PriceAlertsProvider';

const SOL: AlertAsset = {
  kind: 'token', token: { mint: NATIVE_MINT.toBase58(), symbol: 'SOL', name: 'Solana', decimals: 9, imageUrl: null },
};
const POPULAR: readonly AlertAsset[] = [SOL, ...REFERENCE_ASSETS];
const DIRECTIONS = [{ id: 'above', label: 'Above' }, { id: 'below', label: 'Below' }] as const;
type QuoteState = { readonly key: string; readonly value: AlertQuote | null };

function AlertAssetPicker({ onSelect }: { readonly onSelect: (asset: AlertAsset) => void }) {
  const { signer } = useTradingSession();
  const config = readAppConfig();
  const [query, setQuery] = useState('');
  const search = query.trim();
  const mint = isSwapMint(search) ? search : null;
  const matching = POPULAR.filter((asset) => [alertAssetName(asset), alertAssetSymbol(asset), alertAssetKey(asset)]
    .some((value) => value.toLowerCase().includes(search.toLowerCase())));
  const { tokens, pending, failed } = useSearchTokens(config.ok ? config.value.api.origin : null, search, mint, signer);
  const assets = new Map(matching.map((asset) => [alertAssetKey(asset), asset]));
  for (const token of tokens) if (!assets.has(token.mint)) assets.set(token.mint, { kind: 'token', token });
  return (
    <View style={styles.stack}>
      <SearchField autoCapitalize="none" onChangeText={setQuery} placeholder="Name, symbol or mint" value={query} />
      {[...assets.values()].slice(0, 6).map((asset) => (
        <Pressable accessibilityRole="button" key={alertAssetKey(asset)} onPress={() => onSelect(asset)} style={styles.choice}>
          <Text style={styles.label}>{alertAssetSymbol(asset)} · {alertAssetName(asset)}</Text>
          {search === '' || asset.kind !== 'token' ? null : (
            <Text style={styles.caption}>{asset.token.mint.slice(0, 6)}…{asset.token.mint.slice(-6)}</Text>
          )}
        </Pressable>
      ))}
      {assets.size === 0 ? (
        <Text accessibilityLiveRegion="polite" style={styles.caption}>
          {pending ? 'Looking up tokens…' : failed ? 'Token search unavailable.' : 'No matching tokens.'}
        </Text>
      ) : null}
    </View>
  );
}

export function PriceAlertsPanel({ initialAsset, initialMode }: {
  readonly initialAsset: AlertAsset | undefined;
  readonly initialMode: 'setup' | 'manage';
}) {
  const { signer, mainWalletAddress } = useTradingSession();
  const { alerts, loaded, unavailable, refresh, openAsset, pushEnabled, setPushEnabled } = usePriceAlerts();
  const existing = initialAsset === undefined ? null : alerts.find((item) =>
    item.trigger === null && alertAssetKey(item.asset) === alertAssetKey(initialAsset)) ?? null;
  const [mode, setMode] = useState(initialMode);
  const [asset, setAsset] = useState<AlertAsset | null>(initialAsset ?? null);
  const [editing, setEditing] = useState<PriceAlert | null>(existing);
  const [direction, setDirection] = useState<AlertDirection>(existing?.direction ?? 'above');
  const [target, setTarget] = useState(existing?.target ?? '');
  const [quote, setQuote] = useState<QuoteState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const pending = useRef(false);
  const actionAbort = useRef<AbortController | null>(null);
  const draftId = useRef<string | null>(existing?.id ?? null);
  const selectedKey = asset === null ? null : alertAssetKey(asset);
  const price = quote?.key === selectedKey ? quote?.value ?? null : null;

  useEffect(() => () => actionAbort.current?.abort(), [signer]);
  useEffect(() => {
    if (asset === null || signer === null || mode !== 'setup' || saved) return;
    const abort = new AbortController();
    const key = alertAssetKey(asset);
    const update = () => {
      void readAlertQuote(signer, asset, abort.signal).then((value) => {
        if (!abort.signal.aborted) setQuote({ key, value });
      }).catch(() => { if (!abort.signal.aborted) setQuote({ key, value: null }); });
    };
    update();
    const timer = setInterval(update, 45_000);
    return () => { abort.abort(); clearInterval(timer); };
  }, [asset, mode, saved, signer]);
  useEffect(() => { if (mode === 'manage') void refresh(); }, [mode, refresh]);

  const reset = (next: AlertAsset | null, alert: PriceAlert | null = null) => {
    Keyboard.dismiss();
    setAsset(next);
    setEditing(alert);
    draftId.current = alert?.id ?? null;
    setDirection(alert?.direction ?? 'above');
    setTarget(alert?.target ?? '');
    setSaved(false);
    setMessage(null);
    setMode('setup');
  };

  const act = async (run: (signal: AbortSignal) => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage(null);
    const abort = new AbortController();
    actionAbort.current = abort;
    try {
      await run(abort.signal);
    } catch (error) {
      if (!abort.signal.aborted) setMessage(error instanceof GatewayError ? error.message : 'Couldn’t update the alert. Try again.');
    } finally {
      actionAbort.current = null;
      pending.current = false;
      if (!abort.signal.aborted) setBusy(false);
    }
  };

  const save = () => {
    if (asset === null) { setMessage('Select a token.'); return; }
    const value = normalizedAlertTarget(target.endsWith('.') ? target.slice(0, -1) : target);
    if (value === null) { setMessage('Enter a price greater than zero.'); return; }
    if (signer === null || mainWalletAddress === null) { setMessage('Your wallet is still connecting.'); return; }
    Keyboard.dismiss();
    const id = draftId.current ?? randomUUID();
    draftId.current = id;
    void act(async (signal) => {
      await writePriceAlert(signer, { action: 'save', id, asset, direction, target: value }, signal);
      if (signal.aborted) return;
      if (editing === null) {
        try { setSpotBookmark(mainWalletAddress, asset, true); } catch { /* The alert is already saved on the Worker. */ }
      }
      if (!pushEnabled && alerts.length === 0) setSaved(true);
      else {
        showAppToast({ outcome: 'success', message: 'Price alert saved.' });
        closeActionCard();
      }
      void refresh(true);
    });
  };
  const remove = (alert: PriceAlert) => {
    if (signer === null) { setMessage('Your wallet is still connecting.'); return; }
    void act(async (signal) => {
      await writePriceAlert(signer, { action: 'remove', id: alert.id }, signal);
      await refresh(true);
      if (!signal.aborted) setMode('manage');
    });
  };
  const changePush = () => void act(async (signal) => {
    const shouldEnable = !pushEnabled;
    try {
      const active = await setPushEnabled(shouldEnable, signal);
      if (!signal.aborted && shouldEnable && !active) setMessage('Allow Perpal notifications in your phone settings.');
    } catch {
      if (!signal.aborted) setMessage('Couldn’t update phone alerts. Check your notification settings.');
    }
  });
  const status = message === null ? null : <Text accessibilityLiveRegion="polite" style={styles.caption}>{message}</Text>;

  if (saved && mode === 'setup') {
    return (
      <View style={styles.stack}>
        <Text accessibilityRole="header" style={styles.heading}>Alert saved</Text>
        {status}
        {pushEnabled ? null : <ChunkyButton label="Enable phone alerts" loading={busy} onPress={changePush} />}
        <ChunkyButton label="Done" disabled={busy} onPress={closeActionCard} variant={pushEnabled ? 'primary' : 'grey'} />
      </View>
    );
  }
  if (mode === 'manage') {
    const active = alerts.filter((alert) => alert.trigger === null);
    const triggered = alerts.filter((alert) => alert.trigger !== null);
    return (
      <View style={styles.stack}>
        <Text accessibilityRole="header" style={styles.heading}>Price alerts</Text>
        <TextLink label={pushEnabled ? 'Turn off phone alerts' : 'Enable phone alerts'} disabled={busy} onPress={changePush} />
        {status}
        {unavailable ? <TextLink label="Reload alerts" onPress={() => void refresh(true)} /> : null}
        {!loaded && !unavailable ? <Text style={styles.caption}>Loading alerts…</Text> : null}
        {loaded && alerts.length === 0 ? <Text style={styles.caption}>No price alerts yet.</Text> : null}
        {active.length > 0 ? <Text accessibilityRole="header" style={styles.label}>Active</Text> : null}
        {active.map((alert) => (
          <CardField key={alert.id} label={priceAlertTitle(alert)}>
            <View style={styles.controls}>
              <TextLink disabled={busy} label="Edit" onPress={() => reset(alert.asset, alert)} />
              <TextLink disabled={busy} label="Remove" onPress={() => remove(alert)} />
            </View>
          </CardField>
        ))}
        {triggered.length > 0 ? <Text accessibilityRole="header" style={styles.label}>Triggered</Text> : null}
        {triggered.map((alert) => (
          <CardField key={alert.id} label={priceAlertTitle(alert)}>
            <Text style={styles.caption}>{alert.trigger === null ? '' : `Observed ${usdAlertPrice(alert.trigger.price)} · ${new Date(alert.trigger.observedAtMs).toLocaleString()}`}</Text>
            <View style={styles.controls}>
              <TextLink disabled={busy} label="Open asset" onPress={() => openAsset(alert.asset)} />
              <TextLink disabled={busy} label="Remove" onPress={() => remove(alert)} />
            </View>
          </CardField>
        ))}
        <ChunkyButton disabled={busy} label="New alert" onPress={() => reset(null)} />
      </View>
    );
  }

  const currentTarget = normalizedAlertTarget(target);
  const alreadyReached = price !== null && currentTarget !== null && meetsAlertTarget(direction, price.price, currentTarget);
  return (
    <View style={styles.stack}>
      <Text accessibilityRole="header" style={styles.heading}>{editing === null ? 'Set price alert' : 'Edit price alert'}</Text>
      {asset === null ? <AlertAssetPicker onSelect={(next) => reset(next)} /> : (
        <>
          <CardField label="Asset">
            <View style={styles.controls}>
              <Text style={styles.asset}>{alertAssetName(asset)} · Spot</Text>
              {editing === null ? <TextLink disabled={busy} label="Change" onPress={() => reset(null)} /> : null}
            </View>
            <Text style={cardFieldStyles.hint}>
              {price !== null ? `CoinGecko · ${usdAlertPrice(price.price)}`
                : signer === null ? 'Your wallet is still connecting.'
                : quote?.key === selectedKey ? 'Current price unavailable' : 'Checking current price…'}
            </Text>
          </CardField>
          <SegmentedField disabled={busy} label="Trigger" onSelect={setDirection} options={DIRECTIONS} selected={direction} />
          <CardField label="Target price (USD)">
            <RollingAmountInput accessibilityLabel="Target price in USD" decimals={ALERT_DECIMALS} editable={!busy}
              onChange={setTarget} value={target} />
            {alreadyReached ? <Text style={styles.caption}>Triggers after the price crosses this target again.</Text> : null}
          </CardField>
        </>
      )}
      {status}
      {asset === null ? null : <ChunkyButton label={editing === null ? 'Set alert' : 'Save alert'} loading={busy} onPress={save} />}
      <TextLink disabled={busy} label="Manage alerts" onPress={() => { Keyboard.dismiss(); setMessage(null); setMode('manage'); }} />
    </View>
  );
}

function TextLink({ disabled = false, label, onPress }: {
  readonly disabled?: boolean; readonly label: string; readonly onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.linkButton}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.xs },
  heading: { ...typography.heading, color: colors.textPrimary, marginBottom: spacing.xs },
  label: { ...typography.rowLabel, color: colors.textPrimary },
  asset: { ...typography.rowLabel, color: colors.textPrimary, flexShrink: 1 },
  caption: { ...typography.caption, color: colors.textSecondary },
  controls: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.md },
  linkButton: { alignSelf: 'flex-start', minHeight: layout.minTouchTarget, minWidth: layout.minTouchTarget, justifyContent: 'center' },
  link: { ...typography.bodyCompact, color: light.link },
  choice: { minHeight: layout.minTouchTarget, padding: spacing.sm, justifyContent: 'center' },
});
