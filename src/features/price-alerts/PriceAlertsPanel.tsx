import { NATIVE_MINT } from '@solana/spl-token';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Linking, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { CoinGeckoBadge, CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { CardField, RollingAmountInput } from '@/features/portfolio/fields';
import { DirectionSwitch } from '@/features/price-alerts/DirectionSwitch';
import { TargetHint } from '@/features/price-alerts/TargetHint';
import { TokenPickerSkeletonRow } from '@/features/portfolio/public';
import { GatewayError } from '@/integrations/api/gatewayClient';
import { readAlertQuote, writePriceAlert } from '@/integrations/price-alerts/client';
import { PushSetupError, pushPermissionGranted, type PushSetupProblem } from '@/integrations/price-alerts/push';
import {
  ALERT_DECIMALS, REFERENCE_ASSETS, alertAssetKey, alertAssetSymbol, meetsAlertTarget,
  normalizedAlertTarget, type AlertAsset, type AlertDirection, type AlertQuote, type PriceAlert,
} from '@/integrations/price-alerts/protocol';
import { closeActionCard } from '@/storage/actionCard';
import { showAppToast, toastReason } from '@/storage/appToast';
import { setSpotBookmark } from '@/storage/marketBookmarks';
import { colors, motion, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { alertTargetDecimals, setupAlertPrice, targetDistance, usdAlertPrice } from './alertDisplay';
import { AlertAssetPicker, AlertHeader, AlertRow, AssetKey, AssetMark, Notice, useMarketLogos } from './AlertParts';
import { usePriceAlerts } from './PriceAlertsProvider';
import { dp } from '@/theme/density';
import type { LineIconName } from '@/assets/svg/line/LineIcon';

const SOL: AlertAsset = {
  kind: 'token', token: { mint: NATIVE_MINT.toBase58(), symbol: 'SOL', name: 'Solana', decimals: 9, imageUrl: null },
};
const POPULAR: readonly AlertAsset[] = [SOL, ...REFERENCE_ASSETS];
/** The picker or the form arriving: the segment pane's short fade, so the swap reads as one movement. */
const PANE_IN = FadeIn.duration(motion.segment.pane.duration);
type QuoteState = { readonly key: string; readonly value: AlertQuote | null };

export function PriceAlertsPanel({ initialAsset, initialMode }: {
  readonly initialAsset: AlertAsset | undefined;
  readonly initialMode: 'setup' | 'manage';
}) {
  const { priceAlertSigner: signer, mainWalletAddress } = useTradingSession();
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
            ? { label: 'Open Settings', icon: 'settings', onPress: () => void Linking.openSettings() }
            : { label: PUSH_ACTION[push.action].label, icon: PUSH_ACTION[push.action].icon, onPress: changePush, disabled: busy }]}
          detail={push.detail}
          icon="bell"
          title="Phone alerts"
          tone={pushIssue === null ? undefined : 'danger'}
        />
        {status}
        {unavailable ? <AlertRow actions={[{ label: 'Reload alerts', icon: 'retry', onPress: () => void refresh(true) }]} icon="retry" title="Alerts didn’t load" /> : null}
        {!loaded && !unavailable ? [0, 1].map((at) => <TokenPickerSkeletonRow key={at} />) : null}
        {loaded && alerts.length === 0 ? <Text style={styles.empty}>No price alerts yet.</Text> : null}
        {active.length > 0 ? <Text accessibilityRole="header" style={styles.section}>Active</Text> : null}
        {active.map((alert) => (
          <AlertRow
            actions={[
              { label: `Edit ${shortTitle(alert)}`, icon: 'edit', onPress: () => reset(alert.asset, alert), disabled: busy },
              { label: `Remove ${shortTitle(alert)}`, icon: 'delete', onPress: () => remove(alert), disabled: busy, tone: 'danger' },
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
              { label: `Remove ${shortTitle(alert)}`, icon: 'delete', onPress: () => remove(alert), disabled: busy, tone: 'danger' },
            ]}
            detail={alert.trigger === null ? undefined : `Hit ${setupAlertPrice(alert.trigger.price)} · ${new Date(alert.trigger.observedAtMs).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`}
            icon="bell"
            key={alert.id}
            mark={<AssetMark asset={alert.asset} logos={logos} size={dp(32)} />}
            // The whole card opens the market: no Open button.
            disabled={busy}
            onPress={() => openAsset(alert.asset)}
            opens={alertAssetSymbol(alert.asset)}
            title={shortTitle(alert)}
          />
        ))}
        {triggered.length > 0 ? <CoinGeckoCredit /> : null}
      </View>
    );
  }
  const currentTarget = normalizedAlertTarget(target);
  const alreadyReached = price !== null && currentTarget !== null && meetsAlertTarget(direction, price.price, currentTarget);
  const activeCount = alerts.filter((alert) => alert.trigger === null).length;
  // Cents from $1 up (BTC, ETH, SOL), the token's own precision for anything under a dollar.
  const targetDecimals = alertTargetDecimals(price?.price ?? null, asset?.kind === 'reference' ? 2 : ALERT_DECIMALS);
  // One line under the target, always held: how far it is from the price now, or that it is already past.
  const targetMove = price === null || currentTarget === null || alreadyReached ? null : targetDistance(currentTarget, price.price);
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
      {/* The picker and the form fade into one another as an asset is chosen or changed; the card's own
          frame glides to the new height on the shared resize curve, so nothing jumps. */}
      {asset === null ? (
        <Animated.View entering={PANE_IN} key="picker">
          <AlertAssetPicker logos={logos} onSelect={(next) => reset(next)} popular={POPULAR} />
        </Animated.View>
      ) : (
        <Animated.View entering={PANE_IN} key="setup" style={styles.stack}>
          {/* The asset as a grey key: its logo, ticker over its name, and its price now at the right. The
              key itself changes the asset (the chevron says so); while editing an alert it stays put. */}
          <AssetKey
            asset={asset}
            disabled={busy}
            logos={logos}
            onChange={editing === null ? () => reset(null) : undefined}
            price={price === null ? (quote?.key === selectedKey && signer !== null ? 'unavailable' : null) : setupAlertPrice(price.price)}
          />
          {/* One field: [Above | Below] then $ [target]. The switch's arrows and words say what it sets. */}
          <CardField>
            <DirectionSwitch disabled={busy} onSelect={setDirection} selected={direction} />
            <View style={styles.targetLine}>
              <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.currency}>$</Text>
              <RollingAmountInput accessibilityLabel={`Target price for ${alertAssetSymbol(asset)} in US dollars`} decimals={targetDecimals}
                editable={!busy} onChange={setTarget} value={target} />
            </View>
            <TargetHint direction={direction} move={targetMove} reached={alreadyReached} />
          </CardField>
        </Animated.View>
      )}
      {status}
      {asset === null ? null : <ChunkyButton label={editing === null ? 'Set alert' : 'Save alert'} loading={busy} onPress={save} />}
      {/* Every price here, the picker's and the alert's, is CoinGecko's: credited at the card's foot, always. */}
      <CoinGeckoBadge plain prefix="Powered by" />
    </View>
  );
}

type PushIssue = 'blocked' | PushSetupProblem;

/** The phone-alerts row's key for each action: what it is called aloud, and its icon. */
const PUSH_ACTION = {
  'Turn on': { label: 'Turn on phone alerts', icon: 'bell' },
  'Turn off': { label: 'Turn off phone alerts', icon: 'bellOff' },
  Retry: { label: 'Try again', icon: 'retry' },
} as const satisfies Record<'Turn on' | 'Turn off' | 'Retry', { readonly label: string; readonly icon: LineIconName }>;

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
  // The target: a `$` in the secondary ink (6.3:1 on the field) and the figure beside it, which shrinks to
  // fit the field however long it is (`RollingAmountInput`).
  targetLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  currency: { ...typography.amountEntry, color: colors.textSecondary, includeFontPadding: false },
  savedMark: { alignItems: 'center', paddingTop: spacing.sm },
  // Poppins Bold 20, centred under the bell.
  savedTitle: { ...typography.navTitle, textAlign: 'center', marginBottom: spacing.xs, color: colors.textPrimary },
});
