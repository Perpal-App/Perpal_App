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
import { validSwapCatalogToken } from '@/integrations/solana/swapTokenCatalog';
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
type PickerToken = SwapToken & { readonly market?: TokenRowMarket };
type TokenSection = { readonly key: string; readonly title: string; readonly note: string | null; readonly data: readonly PickerToken[] };

/**
 * Choosing a token to swap: a search pill, then filter badges for Jupiter's screened lists
 * (Trending, Memecoins, Top traded), with the reader's own tokens first. Listed tokens show their
 * price and 24h move; the reader's show their balance. Every list token has passed the gateway's
 * safety screen (`TrendingSwapSource`), which the list's header says in two words.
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
  const [response, setResponse] = useState<{ query: string; tokens: readonly SwapToken[] | null } | null>(null);
  const close = useCallback(() => { onClose(); setQuery(''); }, [onClose]);
  const stack = useActionCardStack();
  const search = query.trim();
  const current = response?.query === search ? response : null;
  useEffect(() => {
    if (!visible || search.length < 2 || origin === null || signer === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void postSignedGatewayRequest<SwapToken[]>({
        body: { query: search },
        cluster: 'mainnet',
        operation: SWAP_TOKEN_SEARCH_OPERATION,
        signal: controller.signal,
        signer,
        timeoutMs: 6_000,
        url: new URL(SWAP_TOKEN_SEARCH_PATH, origin).toString(),
      }).then((tokens) => {
        if (!controller.signal.aborted) setResponse({ query: search, tokens: Array.isArray(tokens) ? tokens.filter(validSwapCatalogToken) : null });
      }).catch(() => {
        if (!controller.signal.aborted) setResponse({ query: search, tokens: null });
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [origin, search, signer, visible]);

  const sections = useMemo<readonly TokenSection[]>(() => {
    const listed = feed.tokens.map((token): PickerToken => {
      const market = marketOf(token);
      return market === undefined ? token : { ...token, market };
    });
    const byMint = new Map(listed.map((token) => [token.mint, token]));
    const wallet = options.map((token) => {
      const known = byMint.get(token.mint);
      const name = token.name ?? known?.name;
      return { ...token, ...(name === undefined ? {} : { name }), imageUrl: token.imageUrl ?? known?.imageUrl ?? null };
    });
    const walletMints = new Set(wallet.map((token) => token.mint));
    if (search === '') {
      return [
        { key: 'wallet', title: 'Your tokens', note: null, data: wallet },
        { key: source, title: LIST_TITLES[source], note: 'Jupiter verified · 24h', data: listed.filter((token) => !walletMints.has(token.mint)) },
      ].filter((section) => section.data.length > 0 || section.key === source);
    }
    const term = search.toLowerCase();
    const seen = new Set<string>();
    const matches = [...wallet, ...listed, ...(current?.tokens ?? [])].filter((token) => {
      if (seen.has(token.mint) || ![token.symbol, token.name, token.mint].some((field) => field?.toLowerCase().includes(term))) return false;
      seen.add(token.mint);
      return true;
    });
    return matches.length === 0 ? [] : [{ key: 'search', title: 'Results', note: null, data: matches }];
  }, [current, feed.tokens, options, search, source]);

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
            <Text accessibilityRole="header" numberOfLines={1} style={styles.headerTitle}>{section.title}</Text>
            {section.note === null ? null : <Text numberOfLines={1} style={styles.headerNote}>{section.note}</Text>}
          </View>
        )}
        renderItem={({ item: token }) => {
          const balance = balanceOf(token);
          const held = balance !== null && balance > 0n;
          return (
            <TokenPickerRow
              balance={held ? shortBalance(balance, token.decimals) : null}
              logoUrl={token.imageUrl}
              market={held ? null : token.market ?? null}
              onPress={() => { onSelect(token); close(); }}
              selected={token.mint === selected.mint}
              source={token.name ?? (search === '' ? null : `${token.mint.slice(0, 4)}…${token.mint.slice(-4)}`)}
              symbol={token.symbol}
            />
          );
        }}
        sections={sections}
        showsVerticalScrollIndicator={false}
        stickySectionHeadersEnabled={false}
        style={styles.list}
      />
    </StackedCard>,
  );
  return null;
}

/** A listed token's price at a readable precision and its 24h move with a true minus. */
function marketOf(token: TrendingSwapToken): TokenRowMarket | undefined {
  if (token.priceUsd === null) return undefined;
  const price = token.priceUsd >= 1 ? USD.format(token.priceUsd) : SMALL_USD.format(token.priceUsd);
  const change = token.change24hPct;
  if (change === null) return { price, change: null, up: true };
  const body = Math.abs(change).toFixed(2);
  return { price, change: `${change < 0 && body !== '0.00' ? '\u2212' : '+'}${body}%`, up: change >= 0 };
}
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SMALL_USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 });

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
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxs,
  },
  // 7.36:1 on the card.
  headerTitle: { ...typography.fieldLabel, flexShrink: 1, color: colors.textSecondary },
  headerNote: { ...typography.caption, flexShrink: 0, color: colors.textSecondary },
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
