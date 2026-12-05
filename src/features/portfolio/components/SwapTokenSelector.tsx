import { useCallback, useEffect, useMemo, useState } from 'react';
import { SectionList, StyleSheet, Text, TextInput, View } from 'react-native';

import { useActionCardLayer, useActionCardStack } from '@/components/ui/ActionCard';
import { ActionButton } from '@/components/ui/ActionButton';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { PressableScale } from '@/components/ui/PressableScale';
import { StackedCard } from '@/components/ui/StackedCard';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { TokenPickerRow } from '@/features/portfolio/components/TokenPickerRow';
import { shortBalance } from '@/features/portfolio/components/cardForm/amountEntry';
import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { useTrendingSwapFeed } from '@/features/portfolio/hooks/useTrendingSwapFeed';
import { validSwapCatalogToken } from '@/integrations/solana/swapTokenCatalog';
import type { TrendingSwapSource } from '@/integrations/solana/swapTokenCatalogProtocol';
import { SWAP_TOKEN_SEARCH_OPERATION, SWAP_TOKEN_SEARCH_PATH } from '@/integrations/solana/swapExitQuoteProtocol';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';

const TREND_SOURCES: readonly { readonly id: TrendingSwapSource; readonly label: string }[] = [
  { id: 'jupiter', label: 'Jupiter' },
  { id: 'solana', label: 'Solana' },
];

type TokenSection = { readonly title: string; readonly data: readonly SwapToken[] };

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
  const [source, setSource] = useState<TrendingSwapSource>('jupiter');
  const jupiter = useTrendingSwapFeed(origin, 'jupiter', visible);
  const solana = useTrendingSwapFeed(origin, 'solana', visible);
  const feed = source === 'jupiter' ? jupiter : solana;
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
    const seen = new Set<string>();
    const unique = (tokens: readonly SwapToken[]) => tokens.filter((token) => {
      if (seen.has(token.mint)) return false;
      seen.add(token.mint);
      return true;
    });
    const rank = [...jupiter.tokens, ...solana.tokens, ...(current?.tokens ?? [])];
    const catalog = new Map(rank.map((token) => [token.mint, token]));
    const wallet = options.map((token) => {
      const listed = catalog.get(token.mint);
      if (listed === undefined) return token;
      const name = token.name ?? listed.name;
      return { ...listed, ...token, ...(name === undefined ? {} : { name }), imageUrl: token.imageUrl ?? listed.imageUrl };
    });
    if (search === '') return [
      { title: 'Your tokens', data: unique(wallet) },
      { title: 'Trending in 24 hours', data: unique(feed.tokens) },
    ].filter((section) => section.data.length > 0);
    const term = search.toLowerCase();
    const matches = unique([...wallet, ...rank].filter((token) =>
      [token.symbol, token.name, token.mint].some((field) => field?.toLowerCase().includes(term))));
    return matches.length === 0 ? [] : [{ title: 'Search results', data: matches }];
  }, [current, feed.tokens, jupiter.tokens, options, search, solana.tokens]);

  const footer = search === '' ? (
    feed.loading ? <Text accessibilityLiveRegion="polite" style={styles.note}>Loading trending tokens…</Text>
      : feed.failed ? <ActionButton label="Retry trending tokens" onPress={feed.retry} tone="neutral" />
        : feed.hasMore ? <ActionButton label="More Solana tokens" onPress={feed.loadMore} tone="neutral" />
          : null
  ) : search.length >= 2 && sections.length === 0 ? (
    <Text accessibilityLiveRegion="polite" style={styles.note}>
      {current === null && origin !== null && signer !== null ? 'Searching…'
        : current?.tokens === null ? 'Token search unavailable.' : 'No tokens found.'}
    </Text>
  ) : null;

  useActionCardLayer(
    <StackedCard label={label} onClose={close} stack={stack} visible={visible} keyboard scroll={false}>
      <TextInput
        accessibilityLabel="Search tokens"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={64}
        onChangeText={setQuery}
        placeholder="Name, symbol or mint"
        placeholderTextColor={colors.textSecondary}
        style={styles.search}
        value={query}
      />
      {search === '' ? (
        <SegmentedControl
          accessibilityLabel="Trending token source"
          options={TREND_SOURCES}
          onSelect={setSource}
          selected={source}
        />
      ) : null}
      <SectionList
        keyboardShouldPersistTaps="handled"
        key={search === '' ? source : 'search'}
        keyExtractor={(token) => token.mint}
        ListFooterComponent={footer}
        renderSectionHeader={({ section }) => (
          <Text accessibilityRole="header" style={styles.note}>{section.title}</Text>
        )}
        renderItem={({ item: token }) => {
          const balance = balanceOf(token);
          return (
            <TokenPickerRow
              balance={balance === null || balance === 0n ? null : shortBalance(balance, token.decimals)}
              logoUrl={token.imageUrl}
              onPress={() => { onSelect(token); close(); }}
              selected={token.mint === selected.mint}
              source={`${token.name ? `${token.name} · ` : ''}${token.mint.slice(0, 5)}…${token.mint.slice(-4)}`}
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
  chipFrame: { maxWidth: '100%' },
  chip: {
    minHeight: layout.minTouchTarget, flexDirection: 'row', alignItems: 'center',
    gap: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radii.pill, backgroundColor: light.sheet,
  },
  label: { ...typography.label, flexShrink: 1, color: colors.textPrimary },
  search: {
    ...typography.body, minHeight: layout.minTouchTarget, color: colors.textPrimary,
    backgroundColor: light.sheet, paddingHorizontal: spacing.sm, borderRadius: radii.sm,
  },
  note: { ...typography.caption, color: colors.textSecondary, paddingVertical: spacing.xs },
});
