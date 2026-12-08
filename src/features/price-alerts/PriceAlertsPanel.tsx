import { NATIVE_MINT } from '@solana/spl-token';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Linking, StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { CardField, RollingAmountInput, SegmentedField, cardFieldStyles } from '@/features/portfolio/fields';
import { TokenPickerSkeletonRow } from '@/features/portfolio/public';
import { GatewayError } from '@/integrations/api/gatewayClient';
import { readAlertQuote, writePriceAlert } from '@/integrations/price-alerts/client';
import { PushSetupError, pushPermissionGranted, type PushSetupProblem } from '@/integrations/price-alerts/push';
import {
  ALERT_DECIMALS, REFERENCE_ASSETS, alertAssetKey, alertAssetName, alertAssetSymbol, meetsAlertTarget,
  normalizedAlertTarget, type AlertAsset, type AlertDirection, type AlertQuote, type PriceAlert,
} from '@/integrations/price-alerts/protocol';
import { closeActionCard } from '@/storage/actionCard';
import { showAppToast, toastReason } from '@/storage/appToast';
import { setSpotBookmark } from '@/storage/marketBookmarks';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { usdAlertPrice } from './alertDisplay';
import { AlertAssetPicker, AlertHeader, AlertRow, AssetMark, Notice, Pill, useMarketLogos } from './AlertParts';
import { usePriceAlerts } from './PriceAlertsProvider';
import { dp } from '@/theme/density';

const SOL: AlertAsset = {
  kind: 'token', token: { mint: NATIVE_MINT.toBase58(), symbol: 'SOL', name: 'Solana', decimals: 9, imageUrl: null },
};
const POPULAR: readonly AlertAsset[] = [SOL, ...REFERENCE_ASSETS];
const DIRECTIONS = [{ id: 'above', label: 'Above' }, { id: 'below', label: 'Below' }] as const;
type QuoteState = { readonly key: string; readonly value: AlertQuote | null };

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
  const logos = useMarketLogos();
  const [pushIssue, setPushIssue] = useState<PushIssue | null>(null);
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
      // Short, always: a long server message falls back to a few words.
      if (!abort.signal.aborted) setMessage(toastReason(error instanceof GatewayError ? error : null, 'Couldn’t save. Try again.'));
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
  // Phone alerts that the system blocks, or a change that failed, are said on the row itself in a few words,
  // with the one thing to do next on its pill (open Settings, or try again), never as a sentence under it.
  const changePush = () => void act(async (signal) => {
    const shouldEnable = !pushEnabled;
    setPushIssue(null);
    try {
      const active = await setPushEnabled(shouldEnable, signal);
      // Not granted: the phone's own switch is off, so the way on is its settings, as other apps send you.
      if (!signal.aborted && shouldEnable && !active) setPushIssue('blocked');
    } catch (cause) {
      if (!signal.aborted) setPushIssue(cause instanceof PushSetupError ? cause.problem : 'network');
    }
  });
  // Back from Settings with notifications allowed: turn phone alerts on without another tap.
  useEffect(() => {
    if (pushIssue !== 'blocked') return undefined;
    // Only once the phone says yes, so returning without allowing it never asks again or loops.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void pushPermissionGranted().then((granted) => { if (granted) changePush(); });
    });
    return () => subscription.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-armed only when the issue changes
  }, [pushIssue]);
  const push = pushState(pushEnabled, pushIssue);
  const status = message === null ? null : <Notice text={message} />;

  if (saved && mode === 'setup') {
    return (
      <View style={styles.stack}>
        <View style={styles.savedMark}><Icon3D name="bell" size={dp(56)} /></View>
        <Text accessibilityRole="header" style={styles.savedTitle}>Alert set</Text>
        {status}
        {pushEnabled ? null : pushIssue === null ? <ChunkyButton label="Enable phone alerts" loading={busy} onPress={changePush} /> : (
          <>
            <Notice text={push.detail} />
            {push.action === 'settings' ? <ChunkyButton label="Open Settings" onPress={() => void Linking.openSettings()} />
              : push.action === null ? null : <ChunkyButton label={push.action} loading={busy} onPress={changePush} />}
          </>
        )}
        <ChunkyButton label="Done" disabled={busy} onPress={closeActionCard} variant={pushEnabled ? 'primary' : 'grey'} />
      </View>
    );
  }
  if (mode === 'manage') {
    const active = alerts.filter((alert) => alert.trigger === null);
    const triggered = alerts.filter((alert) => alert.trigger !== null);
    return (
      <View style={styles.stack}>
        <AlertHeader action={{ label: 'New alert', icon: 'add', onPress: () => reset(null), disabled: busy }} title="Price alerts" />
        <AlertRow
          actions={push.action === null ? [] : [push.action === 'settings'
            ? { label: 'Settings', onPress: () => void Linking.openSettings() }
            : { label: push.action, onPress: changePush, disabled: busy }]}
          detail={push.detail}
          icon="bell"
          title="Phone alerts"
          tone={pushIssue === null ? undefined : 'danger'}
        />
        {status}
        {unavailable ? <AlertRow actions={[{ label: 'Reload', onPress: () => void refresh(true) }]} icon="retry" title="Alerts didn’t load" /> : null}
        {!loaded && !unavailable ? [0, 1].map((at) => <TokenPickerSkeletonRow key={at} />) : null}
        {loaded && alerts.length === 0 ? <Text style={styles.empty}>No price alerts yet.</Text> : null}
        {active.length > 0 ? <Text accessibilityRole="header" style={styles.section}>Active</Text> : null}
        {active.map((alert) => (
          <AlertRow
            actions={[
              { label: 'Edit', onPress: () => reset(alert.asset, alert), disabled: busy },
              { label: 'Remove', onPress: () => remove(alert), disabled: busy, tone: 'danger' },
            ]}
            icon={alert.direction === 'above' ? 'trend' : 'trendDown'}
            key={alert.id}
            mark={<AssetMark asset={alert.asset} logos={logos} size={dp(32)} />}
            title={shortTitle(alert)}
          />
        ))}
        {triggered.length > 0 ? <Text accessibilityRole="header" style={styles.section}>Triggered</Text> : null}
        {triggered.map((alert) => (
          <AlertRow
            actions={[
              { label: 'Open', onPress: () => openAsset(alert.asset), disabled: busy },
              { label: 'Remove', onPress: () => remove(alert), disabled: busy, tone: 'danger' },
            ]}
            detail={alert.trigger === null ? undefined : `Hit ${usdAlertPrice(alert.trigger.price)} · ${new Date(alert.trigger.observedAtMs).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`}
            icon="bell"
            key={alert.id}
            mark={<AssetMark asset={alert.asset} logos={logos} size={dp(32)} />}
            title={shortTitle(alert)}
          />
        ))}
      </View>
    );
  }
  const currentTarget = normalizedAlertTarget(target);
  const alreadyReached = price !== null && currentTarget !== null && meetsAlertTarget(direction, price.price, currentTarget);
  const activeCount = alerts.filter((alert) => alert.trigger === null).length;
  return (
    <View style={styles.stack}>
      <AlertHeader
        action={{
          label: activeCount === 0 ? 'My alerts' : `My alerts ${activeCount}`,
          icon: 'notifications-outline',
          onPress: () => { Keyboard.dismiss(); setMessage(null); setMode('manage'); },
          disabled: busy,
        }}
        title={editing === null ? 'Price alert' : 'Edit alert'}
      />
      {asset === null ? <AlertAssetPicker logos={logos} onSelect={(next) => reset(next)} popular={POPULAR} /> : (
        <>
          {/* The asset as a grey key: its mark, ticker, and its live price under it. */}
          <View style={styles.assetCard}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><AssetMark asset={asset} logos={logos} /></View>
            <View style={styles.assetCopy}>
              <Text numberOfLines={1} style={styles.assetTicker}>{alertAssetSymbol(asset)}</Text>
              <Text numberOfLines={1} style={styles.assetName}>
                {price !== null ? `Now ${usdAlertPrice(price.price)}`
                  : signer === null ? 'Wallet connecting…'
                  : quote?.key === selectedKey ? alertAssetName(asset) : 'Checking price…'}
              </Text>
            </View>
            {editing === null ? <Pill disabled={busy} label="Change" onPress={() => reset(null)} /> : null}
          </View>
          <SegmentedField disabled={busy} label="Alert me when the price is" onSelect={setDirection} options={DIRECTIONS} selected={direction} />
          <CardField label="Target price (USD)">
            <RollingAmountInput accessibilityLabel="Target price in USD" decimals={ALERT_DECIMALS} editable={!busy}
              onChange={setTarget} value={target} />
            {alreadyReached ? <Text style={cardFieldStyles.hint}>Triggers after the price crosses this target again.</Text> : null}
          </CardField>
        </>
      )}
      {status}
      {asset === null ? null : <ChunkyButton label={editing === null ? 'Set alert' : 'Save alert'} loading={busy} onPress={save} />}
    </View>
  );
}

type PushIssue = 'blocked' | PushSetupProblem;

/**
 * What the phone-alerts row says and offers, by what stands in the way: notifications switched off for
 * Perpal (open its settings, and it turns on by itself on the way back), an install without the
 * notifications module (only an update helps, so no button), the phone's push service giving no token, or
 * no connection (try again). Never the raw error.
 */
function pushState(enabled: boolean, issue: PushIssue | null): { readonly detail: string; readonly action: 'settings' | 'Turn on' | 'Turn off' | 'Retry' | null } {
  if (issue === 'blocked') return { detail: 'Notifications off', action: 'settings' };
  if (issue === 'build') return { detail: 'Update the app', action: null };
  if (issue === 'service') return { detail: 'Not available yet', action: 'Retry' };
  if (issue === 'network') return { detail: 'No connection', action: 'Retry' };
  return enabled ? { detail: 'On for this phone', action: 'Turn off' } : { detail: 'In the app only', action: 'Turn on' };
}

/** `SOL above $150`: the asset, the direction and the target, without the word `spot`. */
function shortTitle(alert: PriceAlert): string {
  return `${alertAssetSymbol(alert.asset)} ${alert.direction} ${usdAlertPrice(alert.target)}`;
}

const styles = StyleSheet.create({
  stack: { gap: spacing.xs },
  // 12 in the secondary ink, 6.3:1 on the card: a section's name over its rows.
  section: { ...typography.newsMeta, marginTop: spacing.sm, color: colors.textSecondary },
  caption: { ...typography.caption, color: colors.textSecondary },
  empty: { ...typography.bodyCompact, paddingVertical: spacing.md, textAlign: 'center', color: colors.textSecondary },
  // The chosen asset: a grey key on the card, the inner 20 corner, its live price under the ticker.
  assetCard: {
    minHeight: dp(64),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.lg - spacing.xxs,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  assetCopy: { flex: 1, minWidth: 0, gap: dp(2) },
  // Poppins SemiBold 16 (14.8:1 on the key); the price in the figures' face (6.3:1).
  assetTicker: { ...typography.optionTitle, color: colors.textPrimary },
  assetName: { ...typography.rowFigure, color: colors.textSecondary },
  savedMark: { alignItems: 'center', paddingTop: spacing.sm },
  // Poppins Bold 20, centred under the bell.
  savedTitle: { ...typography.navTitle, textAlign: 'center', marginBottom: spacing.xs, color: colors.textPrimary },
});
