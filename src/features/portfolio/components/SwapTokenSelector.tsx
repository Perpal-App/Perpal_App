import { useCallback, useEffect, useMemo, useState } from 'react';
import { SectionList, StyleSheet, Text, View } from 'react-native';

import { useActionCardLayer, useActionCardStack } from '@/components/ui/ActionCard';
import { CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { FilterChips, type FilterChip } from '@/components/ui/FilterChips';
import { SearchField } from '@/components/ui/SearchField';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { PressableScale } from '@/components/ui/PressableScale';
import { StackedCard } from '@/components/ui/StackedCard';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import {
  TOKEN_CARD_LOGO,
  TOKEN_CARD_RADIUS,
  TokenPickerRow,
  type TokenRowMarket,
} from '@/features/portfolio/components/TokenPickerRow';
import { shortBalance } from '@/features/portfolio/components/cardForm/amountEntry';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { useTrendingSwapFeed } from '@/features/portfolio/hooks/useTrendingSwapFeed';
import { searchSwapTokens } from '@/integrations/solana/swapTokenCatalog';
import type { TrendingSwapSource, TrendingSwapToken } from '@/integrations/solana/swapTokenCatalogProtocol';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const FILTERS: readonly FilterChip<TrendingSwapSource>[] = [
  { id: 'trending', label: 'Trending', icon: 'fire', tone: 'orange' },
  { id: 'memes', label: 'Memecoins', icon: 'bolt', tone: 'gold' },
  { id: 'traded', label: 'Top traded', icon: 'trend', tone: 'green' },
];
const LIST_TITLES: Readonly<Record<TrendingSwapSource, string>> = {
  trending: 'Trending now',
  memes: 'Trending memecoins',
  traded: 'Most traded',
};
const SKELETON_ROWS = 4;
type PickerToken = SwapToken & { readonly market?: TokenRowMarket; readonly balance?: bigint };
type TokenSection = {
  readonly key: string;
  readonly title: string;
  readonly note: string | null;
  readonly data: readonly PickerToken[];
  readonly memeDiscovery?: boolean;
};

/**
 * Search and browse screened token lists, with positive wallet holdings first.
 */
export function SwapTokenPicker({
  visible, label, onClose, onSelect, options, origin, selected, signer, balanceOf,
}: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly label: string;
  readonly onSelect: (token: SwapToken) => void;
  readonly options: readonly SwapToken[];
  readonly origin: string | null;
  readonly selected: SwapToken;
  readonly signer: GatewayRequestSigner | null;
  readonly balanceOf: (token: SwapToken) => bigint | null;
}) {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<TrendingSwapSource>('trending');
  const feed = useTrendingSwapFeed(origin, source, visible);
  const [response, setResponse] = useState<{ query: string; tokens: readonly TrendingSwapToken[] | null } | null>(null);
  const close = useCallback(() => { onClose(); setQuery(''); }, [onClose]);
  const stack = useActionCardStack();
  const search = query.trim();
  const current = response?.query === search ? response : null;
  useEffect(() => {
    if (!visible || search.length < 2 || origin === null || signer === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchSwapTokens(origin, search, signer, controller.signal).then((tokens) => {
        if (!controller.signal.aborted) {
          setResponse({ query: search, tokens });
        }
      }).catch(() => {
        if (!controller.signal.aborted) setResponse({ query: search, tokens: null });
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [origin, search, signer, visible]);

  const sections = useMemo<readonly TokenSection[]>(() => {
    const listed = feed.tokens.map(trendingTokenMarket);
    const memeMints = new Set(source === 'memes' ? listed.map(({ mint }) => mint) : []);
    const found = (current?.tokens ?? []).map(trendingTokenMarket);
    const byMint = new Map([...found, ...listed].map((token) => [token.mint, token]));
    const wallet = options.flatMap((token): PickerToken[] => {
      const balance = balanceOf(token);
      if (balance === null || balance <= 0n) return [];
      const known = byMint.get(token.mint);
      const name = token.name ?? known?.name;
      return [{
        ...token,
        balance,
        ...(name === undefined ? {} : { name }),
        ...(known?.market === undefined ? {} : { market: known.market }),
        imageUrl: token.imageUrl ?? known?.imageUrl ?? null,
      }];
    });
    const walletMints = new Set(wallet.map((token) => token.mint));
    if (search === '') {
      const browse = listed.filter((token) => !walletMints.has(token.mint));
      return [
        { key: 'wallet', title: 'Your tokens', note: null, data: wallet, memeDiscovery: wallet.some(({ mint }) => memeMints.has(mint)) },
        {
          key: source,
          title: LIST_TITLES[source],
          note: '24h',
          data: browse,
          memeDiscovery: source === 'memes' && browse.length > 0,
        },
      ].filter((section) => section.data.length > 0 || section.key === source);
    }
    const term = search.toLowerCase();
    const seen = new Set<string>();
    const matches = [...wallet, ...listed, ...found, ...options].filter((token) => {
      if (seen.has(token.mint) || ![token.symbol, token.name, token.mint].some((field) => field?.toLowerCase().includes(term))) return false;
      seen.add(token.mint);
      return true;
    });
    return matches.length === 0 ? [] : [{
      key: 'search', title: 'Results', note: null, data: matches, memeDiscovery: matches.some(({ mint }) => memeMints.has(mint)),
    }];
  }, [balanceOf, current, feed.tokens, options, search, source]);

  const listEmpty = search === '' && feed.tokens.length === 0;
  const footer = search === '' ? (
    listEmpty && feed.loading ? (
      <View accessibilityLabel="Loading tokens" accessibilityRole="progressbar">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => <TokenPickerSkeletonRow key={index} />)}
      </View>
    ) : feed.unavailable && listEmpty ? (
      // No button: it keeps retrying on its own and fills in when the list comes back.
      <Text accessibilityLiveRegion="polite" style={styles.empty}>Trending tokens are unavailable. Trying again…</Text>
    ) : listEmpty ? (
      <Text accessibilityLiveRegion="polite" style={styles.empty}>No tokens pass the safety check right now.</Text>
    ) : null
  ) : search.length >= 2 && sections.length === 0 ? (
    <Text accessibilityLiveRegion="polite" style={styles.empty}>
      {current === null && origin !== null && signer !== null ? 'Searching…'
        : current?.tokens === null ? 'Token search unavailable.' : 'No tokens found.'}
    </Text>
  ) : null;

  useActionCardLayer(
    <StackedCard keyboard label={label} onClose={close} scroll={false} showLabel={false} stack={stack} visible={visible}>
      <SearchField autoCapitalize="none" flush onChangeText={setQuery} placeholder="Name, symbol or mint" value={query} />
      {search === '' ? (
        <View style={styles.filters}>
          <FilterChips chips={FILTERS} inset={spacing.md} onSelect={setSource} selected={source} />
        </View>
      ) : null}
      <SectionList
        keyboardShouldPersistTaps="handled"
        keyExtractor={(token) => token.mint}
        ListFooterComponent={footer}
        ItemSeparatorComponent={CardGap}
        renderSectionHeader={({ section }) => (
          <View>
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.headerTitle}>{section.title}</Text>
              {section.note === null ? null : (
                <View accessibilityLabel="Last 24 hours" accessible style={styles.headerBadge}>
                  <Text style={styles.headerNote}>{section.note}</Text>
                </View>
              )}
            </View>
            {section.memeDiscovery ? <CoinGeckoCredit label="Memecoin discovery by CoinGecko" /> : null}
          </View>
        )}
        renderItem={({ item: token }) => (
          <TokenPickerRow
            balance={token.balance === undefined ? null : shortBalance(token.balance, token.decimals)}
            logoUrl={token.imageUrl}
            market={token.market ?? null}
            onPress={() => { onSelect(token); close(); }}
            selected={token.mint === selected.mint}
            source={token.name ?? (search === '' ? null : `${token.mint.slice(0, 4)}…${token.mint.slice(-4)}`)}
            symbol={token.symbol}
          />
        )}
        sections={sections}
        showsVerticalScrollIndicator={false}
        stickySectionHeadersEnabled={false}
        style={styles.list}
      />
    </StackedCard>,
  );
  return null;
}

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SMALL_USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 });
const PERCENT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A listed token with the figures its picker card shows (price, 24h move, cap, volume). */
export function trendingTokenMarket(token: TrendingSwapToken): PickerToken {
  const price = token.priceUsd;
  const change = token.change24hPct;
  return {
    ...token,
    market: {
      price: price === null ? null : (price >= 1 ? USD : SMALL_USD).format(price),
      change: change === null ? null : changeText(change),
      up: change === null || change >= 0,
      cap: compactValue(token.mcapUsd),
      volume: compactValue(token.volume24hUsd),
    },
  };
}

function changeText(change: number): string {
  if (change === 0) return '0.00%';
  const magnitude = Math.abs(change);
  return `${change < 0 ? '−' : '+'}${magnitude < 0.01 ? '<0.01' : PERCENT.format(magnitude)}%`;
}

/**
 * A market figure in a few characters: `$38.3M`, `$2.1B`, `$845K`. Built by hand rather than with
 * `notation: 'compact'`, which Hermes does not always support and which then printed full figures
 * (`$38,314,601.4`) that pushed the card's facts onto two lines.
 */
function compactValue(value: number | null): string | null {
  if (value === null || !Number.isFinite(value) || value < 0) return null;
  if (value > 0 && value < 0.01) return '<$0.01';
  if (value < 1_000) return USD.format(value);
  const steps = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const;
  for (const [size, suffix] of steps) {
    if (value >= size) {
      const scaled = Math.floor((value / size) * 10) / 10;
      return `$${scaled >= 100 ? Math.floor(scaled) : scaled.toFixed(1).replace(/\.0$/u, '')}${suffix}`;
    }
  }
  return USD.format(value);
}

/** The 8 between token cards. */
function CardGap() {
  return <View style={styles.cardGap} />;
}

/** A row's own shape while its list loads, so the rows that land are the rows that were held. */
export function TokenPickerSkeletonRow() {
  return (
    <View style={styles.skeletonRow}>
      <Skeleton height={TOKEN_CARD_LOGO} radius={TOKEN_CARD_LOGO / 2} width={TOKEN_CARD_LOGO} />
      <View style={styles.skeletonText}>
        <SkeletonText role="label" width={dp(64)} />
        <SkeletonText role="caption" width={dp(112)} />
      </View>
      <SkeletonText align="right" role="label" width={dp(56)} />
    </View>
  );
}

export function SwapTokenSelector({ disabled, label, onOpen, selected }: {
  readonly disabled: boolean;
  readonly label: string;
  readonly onOpen: () => void;
  readonly selected: SwapToken;
}) {
  return (
    <View style={styles.chipFrame}>
      <PressableScale
        accessibilityLabel={`${label}, ${selected.symbol}`}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onOpen}
        style={styles.chip}
      >
        <TokenLogo size={dp(24)} url={selected.imageUrl} />
        <Text style={styles.label}>{selected.symbol}</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flexShrink: 1 },
  // The badges run to the card's edges and scroll sideways; their first and last sit on its padding.
  filters: { marginHorizontal: -spacing.md, paddingTop: spacing.xxs },
  // Section headers: 16 above (between sections), 8 above their first card, on the cards' 4 inset.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.xxs,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  cardGap: { height: spacing.xs },
  // 7.36:1 on the card.
  headerTitle: { ...typography.fieldLabel, flexShrink: 1, color: colors.textSecondary },
  // The window as a small grey badge: 6.27:1 on it.
  headerBadge: {
    paddingHorizontal: spacing.xs,
    paddingVertical: dp(2),
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  headerNote: { ...typography.caption, fontFamily: typography.buttonCompact.fontFamily, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  empty: { ...typography.bodyCompact, color: colors.textSecondary, textAlign: 'center', paddingVertical: spacing.lg },
  skeletonRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, marginBottom: spacing.xs,
    borderRadius: TOKEN_CARD_RADIUS, borderCurve: 'continuous', backgroundColor: colors.surfaceElevated,
  },
  skeletonText: { flex: 1, gap: dp(4) },
  chipFrame: { maxWidth: '100%' },
  chip: {
    minHeight: layout.minTouchTarget, flexDirection: 'row', alignItems: 'center',
    gap: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radii.pill, backgroundColor: light.sheet,
  },
  label: { ...typography.label, flexShrink: 1, color: colors.textPrimary },
});
