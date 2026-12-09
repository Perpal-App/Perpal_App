import { useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { readPriceAlerts } from '@/integrations/price-alerts/client';
import { priceAlertNotificationText } from '@/integrations/price-alerts/notificationText';
import { clearPriceAlertPushResponse, listenForPriceAlertPush, PushSetupError, syncAlertPush } from '@/integrations/price-alerts/push';
import { alertAssetSymbol, type AlertAsset, type PriceAlert } from '@/integrations/price-alerts/protocol';
import { TabEntryReady } from '@/navigation/tabs/tabEntryWork';
import { closeActionCard, openTokenSwap, readActionCard, subscribeActionCard } from '@/storage/actionCard';
import {
  captureInAppNotificationScope, importPriceAlertNotifications, markInAppNotificationRead, type InAppNotification,
} from '@/storage/inAppNotifications';
import { closeNotificationsPanel } from '@/storage/notificationsPanel';
import {
  importedPriceAlertIds, priceAlertPushWanted, saveImportedPriceAlertIds, setPriceAlertPushWanted,
} from '@/storage/priceAlertPreferences';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const REFRESH_MS = 60_000;
const EMPTY: readonly PriceAlert[] = [];
type AlertSession = ReturnType<typeof useTradingSession>['priceAlertSigner'];
type AlertContext = {
  readonly alerts: readonly PriceAlert[];
  readonly loaded: boolean;
  readonly unavailable: boolean;
  readonly refresh: (force?: boolean) => Promise<readonly PriceAlert[] | null>;
  readonly openAsset: (asset: AlertAsset) => void;
  readonly openTriggered: (id: string) => Promise<boolean>;
  readonly pushEnabled: boolean;
  readonly setPushEnabled: (enabled: boolean, signal?: AbortSignal) => Promise<boolean>;
};
const Context = createContext<AlertContext | null>(null);

export function usePriceAlerts(): AlertContext {
  const value = useContext(Context);
  if (value === null) throw new Error('Price alerts require their session provider.');
  return value;
}

function importTriggeredAlerts(alerts: readonly PriceAlert[], scope: ReturnType<typeof captureInAppNotificationScope>) {
  if (scope === null || scope !== captureInAppNotificationScope()) return;
  const seen = importedPriceAlertIds(scope);
  const events = alerts.flatMap((alert): InAppNotification[] => {
    if (alert.trigger === null || seen.has(alert.id)) return [];
    const symbol = alertAssetSymbol(alert.asset);
    const text = priceAlertNotificationText(alert.asset, alert.target, alert.trigger.price);
    return [{
      id: `price-alert:${alert.id}`, createdAtMs: alert.trigger.observedAtMs, kind: 'price-alert', outcome: 'info',
      status: 'info', title: text.line, message: text.spoken, amount: text.change, tokens: [symbol.slice(0, 12)],
      correlationKeys: [], readAtMs: null, version: 2,
    }];
  });
  if (events.length === 0) return;
  importPriceAlertNotifications(scope, events);
  saveImportedPriceAlertIds(scope, [...events.map((event) => event.id.slice('price-alert:'.length)), ...seen]);
}

export function PriceAlertsProvider({ children }: { readonly children: ReactNode }) {
  const { priceAlertSigner: signer, mainWalletAddress } = useTradingSession();
  const entryReady = useContext(TabEntryReady);
  const router = useRouter();
  const [loaded, setLoaded] = useState<{ signer: AlertSession; owner: string; alerts: readonly PriceAlert[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [push, setPush] = useState<{ owner: string; enabled: boolean } | null>(null);
  const [openedPush, setOpenedPush] = useState<string | null>(null);
  const openCard = useSyncExternalStore(subscribeActionCard, readActionCard, readActionCard);
  const seenPush = useRef<string | null>(null);
  const inflight = useRef<{ abort: AbortController; promise: Promise<readonly PriceAlert[] | null> } | null>(null);
  const pushRefresh = useRef<Promise<unknown> | null>(null);
  const retryPush = useRef(false);
  const session = useRef({ signer, owner: mainWalletAddress });
  session.current = { signer, owner: mainWalletAddress };

  const refresh = useCallback((force = false): Promise<readonly PriceAlert[] | null> => {
    if (signer === null || mainWalletAddress === null) return Promise.resolve(null);
    if (inflight.current !== null && !force) return inflight.current.promise;
    inflight.current?.abort.abort();
    const abort = new AbortController();
    const scope = captureInAppNotificationScope();
    const promise = readPriceAlerts(signer, abort.signal).then((alerts) => {
      if (abort.signal.aborted || session.current.signer !== signer || session.current.owner !== mainWalletAddress) return null;
      setLoaded({ signer, owner: mainWalletAddress, alerts });
      setFailed(false);
      try { importTriggeredAlerts(alerts, scope); } catch { /* The server still retains the alert. */ }
      return alerts;
    }).catch(() => {
      if (!abort.signal.aborted && session.current.signer === signer) setFailed(true);
      return null;
    }).finally(() => {
      if (inflight.current?.abort === abort) inflight.current = null;
    });
    inflight.current = { abort, promise };
    return promise;
  }, [mainWalletAddress, signer]);

  const current = loaded?.signer === signer && loaded.owner === mainWalletAddress ? loaded : null;
  const openAsset = useCallback((asset: AlertAsset) => {
    closeNotificationsPanel();
    if (asset.kind === 'token') {
      router.dismissTo('/home');
      openTokenSwap(asset.token);
    } else {
      closeActionCard();
      router.push({ pathname: '/market/[venueRef]', params: { venueRef: asset.symbol } });
    }
  }, [router]);
  const openTriggered = useCallback(async (id: string) => {
    const isTriggered = (alert: PriceAlert) => alert.id === id && alert.trigger !== null;
    const alert = current?.alerts.find(isTriggered) ?? (await refresh())?.find(isTriggered);
    if (alert === undefined || session.current.signer !== signer) return false;
    markInAppNotificationRead(`price-alert:${id}`);
    openAsset(alert.asset);
    return true;
  }, [current, openAsset, refresh, signer]);

  const pushEnabled = push?.owner === mainWalletAddress && push.enabled;
  const refreshPush = useCallback((signal?: AbortSignal) => {
    if (signer === null || mainWalletAddress === null || pushRefresh.current !== null) return;
    retryPush.current = false;
    // Existing system permission can enable price alerts unless the wallet explicitly opted out.
    try { if (priceAlertPushWanted(mainWalletAddress) === false) return; } catch { return; }
    const task = syncAlertPush(signer, 'refresh', signal).then((active) => {
      if (!signal?.aborted && session.current.signer === signer) setPush({ owner: mainWalletAddress, enabled: active });
    }).catch((cause) => {
      if (signal?.aborted || session.current.signer !== signer) return;
      const problem = cause instanceof PushSetupError ? cause.problem : 'network';
      retryPush.current = problem === 'network';
      console.warn('[Perpal price alerts]', { event: 'push_registration_failed', problem });
      setPush({ owner: mainWalletAddress, enabled: false });
    }).finally(() => { if (pushRefresh.current === task) pushRefresh.current = null; });
    pushRefresh.current = task;
  }, [mainWalletAddress, signer]);

  useEffect(() => {
    setFailed(false);
    return () => {
      inflight.current?.abort.abort();
      inflight.current = null;
      pushRefresh.current = null;
      retryPush.current = false;
    };
  }, [mainWalletAddress, signer]);

  useEffect(() => {
    if (!entryReady) return;
    const abort = new AbortController();
    const refreshActive = () => {
      if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      void refresh();
      refreshPush(abort.signal);
    };
    const idle = requestIdleCallback(refreshActive, { timeout: 500 });
    const release = listenForPriceAlertPush((id) => {
      if (seenPush.current !== id) setOpenedPush(id);
    }, () => { void refresh(); }, () => refreshPush(abort.signal));
    const state = AppState.addEventListener('change', (status) => {
      if (status === 'active') refreshActive();
    });
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      void refresh();
      if (retryPush.current) refreshPush(abort.signal);
    }, REFRESH_MS);
    return () => {
      cancelIdleCallback(idle);
      clearInterval(timer);
      abort.abort();
      release();
      state.remove();
    };
  }, [entryReady, refresh, refreshPush]);

  const setPushEnabled = useCallback(async (enabled: boolean, signal?: AbortSignal) => {
    if (signer === null || mainWalletAddress === null) return false;
    // Serialise a settings change behind any automatic token refresh.
    await pushRefresh.current?.catch(() => undefined);
    if (signal?.aborted || session.current.signer !== signer) return false;
    // Keep the opt-in through a registration failure so the next foreground can retry it.
    if (enabled) setPriceAlertPushWanted(mainWalletAddress, true);
    const task = syncAlertPush(signer, enabled ? 'enable' : 'disable', signal);
    pushRefresh.current = task;
    try {
      const active = await task;
      if (signal?.aborted || session.current.signer !== signer) return false;
      if (!enabled) setPriceAlertPushWanted(mainWalletAddress, false);
      setPush({ owner: mainWalletAddress, enabled: active });
      return active;
    } finally {
      if (pushRefresh.current === task) pushRefresh.current = null;
    }
  }, [mainWalletAddress, signer]);

  useEffect(() => {
    if (openedPush === null || signer === null || current === null) return;
    if (openCard !== null) return;
    seenPush.current = openedPush;
    setOpenedPush(null);
    clearPriceAlertPushResponse();
    void openTriggered(openedPush).catch(() => undefined);
  }, [current, openCard, openTriggered, openedPush, signer]);

  const value = useMemo<AlertContext>(() => ({
    alerts: current?.alerts ?? EMPTY, loaded: current !== null, unavailable: failed,
    refresh, openAsset, openTriggered, pushEnabled, setPushEnabled,
  }), [current, failed, openAsset, openTriggered, pushEnabled, refresh, setPushEnabled]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
