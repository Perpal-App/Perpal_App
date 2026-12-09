import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { readWatchlistQuotes } from '@/integrations/price-alerts/client';
import {
  alertAssetKey, alertAssetSymbol, MAX_SAMPLE_AGE_MS, type AlertAsset, type AlertQuote,
} from '@/integrations/price-alerts/protocol';
import { openPriceAlerts } from '@/storage/actionCard';
import { readSpotBookmarks, setSpotBookmark, subscribeMarketBookmarks } from '@/storage/marketBookmarks';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { priceAlertTitle, usdAlertPrice } from './alertDisplay';
import { usePriceAlerts } from './PriceAlertsProvider';
import { dp } from '@/theme/density';

const EMPTY: readonly AlertAsset[] = [];
const MOVE = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function useSpotBookmarks(owner: string | null): readonly AlertAsset[] {
  const [state, setState] = useState<{ owner: string; assets: readonly AlertAsset[] } | null>(null);
  useEffect(() => {
    if (owner === null) return;
    let assets = readSpotBookmarks(owner);
    setState({ owner, assets });
    return subscribeMarketBookmarks(() => {
      const next = readSpotBookmarks(owner);
      if (JSON.stringify(next) !== JSON.stringify(assets)) {
        assets = next;
        setState({ owner, assets });
      }
    });
  }, [owner]);
  return state?.owner === owner ? state.assets : EMPTY;
}

/**
 * The price-alert key: the 3D bell. `compact` draws it in a 32 slot inside a card (48 to touch with its
 * slop), beside the bookmark star, instead of a full 48 key of its own.
 */
export function PriceAlertBell({ asset, compact = false, onPress }: {
  readonly asset: AlertAsset;
  readonly compact?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable accessibilityLabel={`Set ${alertAssetSymbol(asset)} price alert`} accessibilityRole="button"
      hitSlop={compact ? 8 : undefined} onPress={onPress} style={compact ? styles.compactKey : styles.key}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name="bell" size={compact ? dp(22) : dp(24)} />
      </View>
    </Pressable>
  );
}

export function SpotBookmarks({ assets, gutter }: { readonly assets: readonly AlertAsset[]; readonly gutter: number }) {
  const { signer, mainWalletAddress } = useTradingSession();
  const { alerts, openAsset } = usePriceAlerts();
  const [quotes, setQuotes] = useState<ReadonlyMap<string, AlertQuote>>(() => new Map());
  useFocusEffect(useCallback(() => {
    if (signer === null || assets.length === 0) return;
    const controller = new AbortController();
    const refresh = () => void readWatchlistQuotes(signer, assets, controller.signal).then((next) => {
      if (!controller.signal.aborted) setQuotes(next);
    }).catch(() => {
      if (!controller.signal.aborted) setQuotes(new Map());
    });
    refresh();
    const timer = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 60_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [assets, signer]));
  const active = useMemo(() => {
    const byAsset = new Map<string, string>();
    for (const item of alerts) {
      const key = alertAssetKey(item.asset);
      if (item.trigger === null && !byAsset.has(key)) byAsset.set(key, priceAlertTitle(item));
    }
    return byAsset;
  }, [alerts]);
  if (assets.length === 0) return null;
  const now = Date.now();
  const hasFreshPrices = assets.some((asset) => {
    const quote = quotes.get(alertAssetKey(asset));
    return quote !== undefined && now - quote.observedAtMs <= MAX_SAMPLE_AGE_MS;
  });
  return (
    <View style={[styles.list, { paddingHorizontal: gutter }]}>
      <Text accessibilityRole="header" style={styles.title}>Spot bookmarks</Text>
      {assets.map((asset) => {
        const key = alertAssetKey(asset);
        const quote = quotes.get(key);
        const fresh = quote !== undefined && now - quote.observedAtMs <= MAX_SAMPLE_AGE_MS ? quote : null;
        const change = fresh?.change24h == null ? null : Number(fresh.change24h);
        return (
          <View key={key} style={styles.row}>
            <Pressable accessibilityRole="button" onPress={() => openAsset(asset)} style={styles.body}>
              <Text style={styles.title}>{alertAssetSymbol(asset)}</Text>
              <Text style={styles.caption}>{fresh === null ? 'Price unavailable' : usdAlertPrice(fresh.price)}</Text>
              {change === null ? null : <Text style={styles.caption}>{change > 0 ? '+' : ''}{MOVE.format(change)}% · 24h</Text>}
              {active.has(key) ? <Text style={styles.caption}>{active.get(key)}</Text> : null}
            </Pressable>
            <PriceAlertBell asset={asset} onPress={() => openPriceAlerts('setup', asset)} />
            <Pressable accessibilityLabel={`Remove ${alertAssetSymbol(asset)} bookmark`} accessibilityRole="button"
              onPress={() => { if (mainWalletAddress !== null) setSpotBookmark(mainWalletAddress, asset, false); }} style={styles.key}>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><Icon3D name="star" size={dp(24)} /></View>
            </Pressable>
          </View>
        );
      })}
      {hasFreshPrices ? <CoinGeckoCredit label="Price data by CoinGecko" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.xs, paddingTop: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: radii.panel, backgroundColor: light.sheet, padding: spacing.sm },
  body: { flex: 1, minWidth: 0, gap: spacing.xxs },
  key: { minWidth: layout.minTouchTarget, minHeight: layout.minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  compactKey: { width: dp(32), height: dp(32), alignItems: 'center', justifyContent: 'center' },
  title: { ...typography.rowLabel, color: colors.textPrimary },
  caption: { ...typography.caption, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
});
