import { NATIVE_MINT } from '@solana/spl-token';
import { requireOptionalNativeModule } from 'expo';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { SearchField } from '@/components/ui/SearchField';
import { readAppConfig } from '@/config/appConfig';
import { cachedBalances } from '@/features/account/hooks/walletBalanceCache';
import { NewsScreenHeader } from '@/features/home/components/NewsScreenHeader';
import { matchesSearch, searchWords, tokenMintFromSearch } from '@/features/home/components/searchMatching';
import { useMarketBriefing } from '@/features/home/hooks/useMarketBriefing';
import { useSearchTokens } from '@/features/home/hooks/useSearchTokens';
import { usePhoenixMarkets } from '@/features/trade/public';
import { isSwapTokenDecimals, type SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { openActionCard, openTokenSwap, type ActionCardKind } from '@/storage/actionCard';
import { layout, light, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

type Result = { readonly key: string; readonly label: string; readonly detail?: string; readonly run: () => void };
const SOL: SwapToken = { mint: NATIVE_MINT.toBase58(), symbol: 'SOL', name: 'Solana', decimals: 9, imageUrl: null };
// Older dev clients can still search and paste until the camera module is installed in a new build.
const camera = Platform.OS === 'web' || requireOptionalNativeModule('ExpoCamera') !== null
  ? require('expo-camera') as typeof import('expo-camera')
  : null;
const CameraView = camera?.CameraView;

export function SearchScreen() {
  const router = useRouter();
  const gutter = useContentGutter();
  const config = readAppConfig();
  const api = config.ok ? config.value.api : null;
  const phoenix = config.ok ? config.value.perps : null;
  const { mainWalletAddress, signer } = useTradingSession();
  const { markets } = usePhoenixMarkets(phoenix?.phoenixApiOrigin ?? '', '', '');
  const { data } = useMarketBriefing(api?.marketBriefingUrl ?? '');
  const [query, setQuery] = useState('');
  const [autoMint, setAutoMint] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const scanHandled = useRef(false);
  const focused = useRef(false);
  const scanRequested = useRef(false);
  const leaving = useRef(false);
  const normalized = query.trim();
  const mint = tokenMintFromSearch(normalized);
  const publicTokenQuery = /^(?:https?:|solana:)|\b(?:news|history|failed|pending|address|receipt)\b/iu.test(normalized)
    ? '' : normalized;
  const { tokens: remote, pending, failed } = useSearchTokens(api?.origin ?? null, publicTokenQuery, mint, signer);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    leaving.current = false;
    return () => {
      focused.current = false;
      scanRequested.current = false;
      setScanning(false);
      setAutoMint(null);
    };
  }, []));
  useEffect(() => {
    if (!scanning) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      setScanning(false);
      return true;
    });
    return () => listener.remove();
  }, [scanning]);

  const leaveForCard = useCallback((kind: ActionCardKind, token?: SwapToken) => {
    if (!focused.current || leaving.current) return;
    leaving.current = true;
    Keyboard.dismiss();
    router.dismissTo('/home');
    if (token === undefined) openActionCard(kind);
    else openTokenSwap(token);
  }, [router]);
  const go = (href: Href) => {
    Keyboard.dismiss();
    router.push(href);
  };

  const wallet = cachedBalances(null, mainWalletAddress)?.balances;
  const seedTokens = useMemo(() => {
    const byMint = new Map<string, SwapToken>([[SOL.mint, SOL]]);
    const usdc = phoenix?.usdcMint;
    if (usdc) byMint.set(usdc, { mint: usdc, symbol: 'USDC', name: 'USD Coin', decimals: 6, imageUrl: null });
    for (const holding of wallet?.mainWallet?.holdings ?? []) {
      if (holding.baseUnits <= 0n || !isSwapTokenDecimals(holding.decimals) || byMint.has(holding.mint)) continue;
      const metadata = wallet?.tokenMetadata.get(holding.mint);
      byMint.set(holding.mint, {
        mint: holding.mint, decimals: holding.decimals,
        symbol: metadata?.symbol ?? holding.mint.slice(0, 6), imageUrl: metadata?.imageUrl ?? null,
      });
    }
    return byMint;
  }, [phoenix?.usdcMint, wallet?.mainWallet, wallet?.tokenMetadata]);
  const exact = mint === null ? undefined : seedTokens.get(mint) ?? remote.find((entry) => entry.mint === mint);
  const autoToken = exact?.mint === autoMint ? exact : undefined;
  useEffect(() => {
    if (autoToken !== undefined) leaveForCard('swap', autoToken);
  }, [autoToken, leaveForCard]);

  const words = searchWords(normalized);
  const action = (key: ActionCardKind, label: string): Result => ({ key, label, run: () => leaveForCard(key) });
  const destination = (key: string, label: string, href: Href): Result => ({ key, label, run: () => go(href) });
  const shortcuts = [action('swap', 'Swap'), action('receive', 'Receive'), destination('history', 'History', '/history')];
  const destinations = [...shortcuts, action('withdraw', 'Send'), action('market-mood', 'Fear & Greed'),
    destination('markets', 'Markets', '/trade'), destination('portfolio', 'Portfolio', '/portfolio'),
    destination('profile', 'Profile', '/account'), destination('news', 'Market news', '/news'),
    destination('events', 'Events', { pathname: '/news', params: { tab: 'events' } })];
  const tokenRows = new Map(Array.from(seedTokens.values())
    .filter((token) => matchesSearch(words, token.symbol, token.name ?? ''))
    .map((token) => [token.mint, token]));
  for (const token of remote) tokenRows.set(token.mint, token);
  const spot: Result[] = (mint === null ? Array.from(tokenRows.values()) : exact === undefined ? [] : [exact])
    .sort((a, b) => Number(b.symbol.toLowerCase() === normalized.toLowerCase()) -
      Number(a.symbol.toLowerCase() === normalized.toLowerCase()))
    .slice(0, 12).map((token) => ({
      key: token.mint, label: token.symbol,
      detail: [token.name === token.symbol ? undefined : token.name, `${token.mint.slice(0, 4)}…${token.mint.slice(-4)}`].filter(Boolean).join(' · '),
      run: () => leaveForCard('swap', token),
    }));
  const perps = markets.filter((market) => matchesSearch(words, market.baseAsset, market.displayName, 'perps'))
    .slice(0, 8).map((market): Result => ({
      key: market.venueRef, label: market.baseAsset, detail: market.displayName,
      run: () => go({ pathname: '/market/[venueRef]', params: { venueRef: market.venueRef } }),
    }));
  const news = data?.news.filter((item) => matchesSearch(words.filter((word) => word !== 'news'),
    item.headline, item.source, ...item.relatedTokens.flatMap((token) => [token.name, token.symbol])))
    .slice(0, 6).map((item): Result => ({
      key: item.url, label: item.headline, detail: item.source,
      run: () => go({ pathname: '/news', params: { tab: item.category, article: item.url } }),
    })) ?? [];
  const events = data?.events.filter((item) => matchesSearch(words, item.event,
    /inflation/i.test(item.event) ? 'CPI' : '')).slice(0, 6).map((item): Result => ({
      key: `${item.scheduledAtMs}:${item.event}`, label: item.event,
      detail: new Date(item.scheduledAtMs).toLocaleDateString(),
      run: () => go({ pathname: '/news', params: { tab: 'events', event: `${item.scheduledAtMs}:${item.event}` } }),
    })) ?? [];
  const sections = (normalized === '' ? [{ title: 'Shortcuts', data: shortcuts }] : [
    { title: 'In Perpal', data: destinations.filter((item) => mint === null && matchesSearch(words, item.label, item.key)) },
    { title: 'Spot', data: spot },
    { title: 'Perps', data: mint === null ? perps : [] },
    { title: 'Events', data: mint === null ? events : [] },
    { title: 'News', data: mint === null ? news : [] },
  ]).filter((section) => section.data.length > 0);

  const change = (value: string) => {
    setNotice(null);
    setQuery(value);
    setAutoMint(value.length - query.length > 8 ? tokenMintFromSearch(value) : null);
  };
  const useMint = (value: string) => {
    const resolved = tokenMintFromSearch(value);
    setScanning(false);
    if (resolved === null) {
      setNotice('Use a Solana token mint.');
      return;
    }
    setNotice(null);
    setQuery(resolved);
    setAutoMint(resolved);
  };
  const scan = async () => {
    if (scanRequested.current) return;
    if (camera === null) {
      setNotice('Camera unavailable. Paste a token mint instead.');
      return;
    }
    scanRequested.current = true;
    try {
      const current = await camera.Camera.getCameraPermissionsAsync();
      if (!focused.current) return;
      const permission = current.granted ? current : await camera.Camera.requestCameraPermissionsAsync();
      if (!focused.current) return;
      if (!permission.granted) {
        setNotice('Camera access is off. Paste a token mint instead.');
        return;
      }
      scanHandled.current = false;
      Keyboard.dismiss();
      setNotice(null);
      setScanning(true);
    } catch {
      if (focused.current) setNotice('Camera unavailable. Paste a token mint instead.');
    } finally {
      scanRequested.current = false;
    }
  };

  return (
    <AppScreen scroll={false}>
      <View style={[styles.column, { paddingHorizontal: gutter }]}>
        <NewsScreenHeader fallback="/home" title="Search" />
        {scanning && CameraView !== undefined ? (
          <>
            <Text style={styles.note}>Scan a Solana token QR code.</Text>
            <CameraView
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              facing="back"
              onBarcodeScanned={({ data: scanned }) => {
                if (scanHandled.current) return;
                scanHandled.current = true;
                useMint(scanned);
              }}
              onMountError={() => {
                setScanning(false);
                setNotice('Camera unavailable. Paste a token mint instead.');
              }}
              style={styles.camera}
            />
            <TextButton label="Close scanner" onPress={() => setScanning(false)} />
          </>
        ) : (
          <>
            <SearchField autoCapitalize="none" autoFocus flush onChangeText={change} placeholder="Search Perpal" value={query} />
            <View style={styles.tools}>
              <TextButton label="Scan token" onPress={() => void scan()} />
              <TextButton label="Paste mint" onPress={() => void Clipboard.getStringAsync().then((value) => {
                if (focused.current) useMint(value);
              }).catch(() => { if (focused.current) setNotice('Couldn’t read the clipboard.'); })} />
            </View>
            {notice === null ? null : <Text accessibilityLiveRegion="polite" style={styles.note}>{notice}</Text>}
            <SectionList
              keyboardShouldPersistTaps="handled"
              keyExtractor={(item) => item.key}
              ListEmptyComponent={normalized === '' ? null : (
                <Text accessibilityLiveRegion="polite" style={styles.note}>
                  {pending ? 'Looking up tokens…' : mint !== null ? 'Couldn’t look up this token mint.'
                    : failed ? 'Token search unavailable.' : 'No results found.'}
                </Text>
              )}
              ListFooterComponent={normalized !== '' && sections.length > 0 && (pending || failed) ? (
                <Text accessibilityLiveRegion="polite" style={styles.note}>
                  {pending ? 'Looking up tokens…' : 'More token results are unavailable.'}
                </Text>
              ) : null}
              renderItem={({ item }) => (
                <Pressable accessibilityRole="button" onPress={item.run} style={styles.row}>
                  <Text style={styles.label}>{item.label}</Text>
                  {item.detail === undefined ? null : <Text style={styles.note}>{item.detail}</Text>}
                </Pressable>
              )}
              renderSectionHeader={({ section }) => <Text accessibilityRole="header" style={styles.heading}>{section.title}</Text>}
              sections={sections}
              stickySectionHeadersEnabled={false}
              style={styles.results}
            />
          </>
        )}
      </View>
    </AppScreen>
  );
}

function TextButton({ label, onPress }: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.textButton}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1, alignSelf: 'center', width: '100%', maxWidth: layout.maxContentWidth, gap: spacing.xs },
  results: { flex: 1 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  textButton: { minHeight: layout.minTouchTarget, minWidth: layout.minTouchTarget, justifyContent: 'center' },
  camera: { minHeight: 120, flex: 1, borderRadius: radii.lg, overflow: 'hidden' },
  link: { ...typography.bodyCompact, color: light.link },
  heading: { ...typography.rowLabel, color: light.text, paddingVertical: spacing.xs },
  row: { minHeight: layout.minTouchTarget, padding: spacing.sm, marginBottom: spacing.xs, borderRadius: radii.lg, backgroundColor: light.sheet },
  label: { ...typography.bodyCompact, color: light.text },
  note: { ...typography.caption, color: light.textSecondary },
});
