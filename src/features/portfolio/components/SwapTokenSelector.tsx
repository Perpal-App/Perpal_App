import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { useActionCardLayer, useActionCardStack } from '@/components/ui/ActionCard';
import { PressableScale } from '@/components/ui/PressableScale';
import { StackedCard } from '@/components/ui/StackedCard';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { TokenPickerRow } from '@/features/portfolio/components/TokenPickerRow';
import { shortBalance } from '@/features/portfolio/components/cardForm/amountEntry';
import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { isSwapTokenDecimals, type SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { isSwapMint, SWAP_TOKEN_SEARCH_OPERATION, SWAP_TOKEN_SEARCH_PATH } from '@/integrations/solana/swapExitQuoteProtocol';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';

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
        if (!controller.signal.aborted) setResponse({ query: search, tokens: tokens.filter(validToken) });
      }).catch(() => {
        if (!controller.signal.aborted) setResponse({ query: search, tokens: null });
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [origin, search, signer, visible]);

  const visibleTokens = new Map(
    options.filter((token) => [token.symbol, token.name, token.mint].some(
      (field) => field?.toLowerCase().includes(search.toLowerCase()),
    )).map((token) => [token.mint, token]),
  );
  for (const token of current?.tokens ?? []) {
    if (!visibleTokens.has(token.mint)) visibleTokens.set(token.mint, token);
  }

  useActionCardLayer(
    <StackedCard label={label} onClose={close} stack={stack} visible={visible} keyboard>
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
      {Array.from(visibleTokens.values()).slice(0, 30).map((token) => {
        const balance = balanceOf(token);
        return (
          <TokenPickerRow
            balance={balance === null ? null : shortBalance(balance, token.decimals)}
            key={token.mint}
            logoUrl={token.imageUrl}
            onPress={() => { onSelect(token); close(); }}
            selected={token.mint === selected.mint}
            source={`${token.name ? `${token.name} · ` : ''}${token.mint.slice(0, 5)}…${token.mint.slice(-4)}`}
            symbol={token.symbol}
          />
        );
      })}
      {search.length >= 2 && visibleTokens.size === 0 ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {current === null && origin !== null && signer !== null ? 'Searching…'
            : current?.tokens === null ? 'Token search unavailable.' : 'No tokens found.'}
        </Text>
      ) : null}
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

function validToken(token: SwapToken): boolean {
  return isSwapMint(token?.mint) && typeof token.symbol === 'string' && token.symbol.length > 0 &&
    isSwapTokenDecimals(token.decimals);
}

const styles = StyleSheet.create({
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
