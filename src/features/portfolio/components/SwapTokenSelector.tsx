import { useCallback, useEffect, useMemo, useState } from 'react';
import { SectionList, StyleSheet, Text, View } from 'react-native';

import { useActionCardLayer, useActionCardStack } from '@/components/ui/ActionCard';
import { FilterChips, type FilterChip } from '@/components/ui/FilterChips';
import { SearchField } from '@/components/ui/SearchField';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { PressableScale } from '@/components/ui/PressableScale';
import { StackedCard } from '@/components/ui/StackedCard';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { TokenPickerRow, type TokenRowMarket } from '@/features/portfolio/components/TokenPickerRow';
import { shortBalance } from '@/features/portfolio/components/cardForm/amountEntry';
import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { useTrendingSwapFeed } from '@/features/portfolio/hooks/useTrendingSwapFeed';
import { parseSwapCatalogRows } from '@/integrations/solana/swapTokenCatalog';
import type { TrendingSwapSource, TrendingSwapToken } from '@/integrations/solana/swapTokenCatalogProtocol';
import { SWAP_TOKEN_SEARCH_OPERATION, SWAP_TOKEN_SEARCH_PATH } from '@/integrations/solana/swapExitQuoteProtocol';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';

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
type TokenSection = { readonly key: string; readonly title: string; readonly note: string | null; readonly data: readonly PickerToken[] };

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
      void postSignedGatewayRequest<unknown>({
        body: { query: search },
        cluster: 'mainnet',
        operation: SWAP_TOKEN_SEARCH_OPERATION,
        signal: controller.signal,
        signer,
        timeoutMs: 6_000,
        url: new URL(SWAP_TOKEN_SEARCH_PATH, origin).toString(),
      }).then((tokens) => {
        if (!controller.signal.aborted) {
          setResponse({ query: search, tokens: Array.isArray(tokens) ? parseSwapCatalogRows(tokens) : null });
        }
      }).catch(() => {
        if (!controller.signal.aborted) setResponse({ query: search, tokens: null });
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [origin, search, signer, visible]);

  const sections = useMemo<readonly TokenSection[]>(() => {
    const listed = feed.tokens.map(withMarket);
    const found = (current?.tokens ?? []).map(withMarket);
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
      return [
        { key: 'wallet', title: 'Your tokens', note: null, data: wallet },
        {
          key: source,
          title: LIST_TITLES[source],
          note: source === 'memes' ? 'CoinGecko · 24h' : 'Jupiter · 24h',
          data: listed.filter((token) => !walletMints.has(token.mint)),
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
    return matches.length === 0 ? [] : [{ key: 'search', title: 'Results', note: null, data: matches }];
  }, [balanceOf, current, feed.tokens, options, search, source]);

  const listEmpty = search === '' && feed.tokens.length === 0;
  const footer = search === '' ? (
    listEmpty && feed.loading ? (
      <View accessibilityLabel="Loading tokens" accessibilityRole="progressbar">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => <SkeletonRow key={index} />)}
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
    <StackedCard label={label} onClose={close} stack={stack} visible={visible} keyboard scroll={false}>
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
        renderSectionHeader={({ section }) => (
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.headerTitle}>{section.title}</Text>
            {section.note === null ? null : <Text style={styles.headerNote}>{section.note}</Text>}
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
const COMPACT_USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
const PERCENT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function withMarket(token: TrendingSwapToken): PickerToken {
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

function compactValue(value: number | null): string | null {
  if (value === null) return null;
  if (value > 0 && value < 0.01) return '<$0.01';
  return (value < 1_000 ? USD : COMPACT_USD).format(value);
}

/** A row's own shape while its list loads, so the rows that land are the rows that were held. */
function SkeletonRow() {
  return (
    <View style={styles.skeletonRow}>
      <Skeleton height={36} radius={18} width={36} />
      <View style={styles.skeletonText}>
        <SkeletonText role="label" width={64} />
        <SkeletonText role="caption" width={112} />
      </View>
      <SkeletonText align="right" role="label" width={56} />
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
        <TokenLogo size={24} url={selected.imageUrl} />
        <Text style={styles.label}>{selected.symbol}</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flexShrink: 1 },
  // The badges run to the card's edges and scroll sideways; their first and last sit on its padding.
  filters: { marginHorizontal: -spacing.md, paddingTop: spacing.xxs },
  // Section headers align with the rows' content (their 12 inset).
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxs,
  },
  // 7.36:1 on the card.
  headerTitle: { ...typography.fieldLabel, flexShrink: 1, color: colors.textSecondary },
  headerNote: { ...typography.caption, flexShrink: 1, color: colors.textSecondary },
  empty: { ...typography.bodyCompact, color: colors.textSecondary, textAlign: 'center', paddingVertical: spacing.lg },
  skeletonRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm },
  skeletonText: { flex: 1, gap: 4 },
  chipFrame: { maxWidth: '100%' },
  chip: {
    minHeight: layout.minTouchTarget, flexDirection: 'row', alignItems: 'center',
    gap: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radii.pill, backgroundColor: light.sheet,
  },
  label: { ...typography.label, flexShrink: 1, color: colors.textPrimary },
});
