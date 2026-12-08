import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatCompactUsd, parseAmount } from '@/domain/money/amount';
import { NewsScreenHeader } from '@/features/home/components/NewsScreenHeader';
import { useSearchTokens } from '@/features/home/hooks/useSearchTokens';
import { readTokenDetailsSelection } from '@/features/home/tokenDetailsSelection';
import { TokenLogo } from '@/features/portfolio/public';
import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';
import { fetchSwapTokenMarketCheck } from '@/integrations/solana/swapTokenCatalog';
import type { SwapTokenMarketCheck } from '@/integrations/solana/swapTokenCatalogProtocol';
import { openTokenSwap } from '@/storage/actionCard';
import { dp } from '@/theme/density';
import { layout, light, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const REFRESH_MS = 60_000;
const MAX_CHECK_AGE_MS = 180_000;
const UNAVAILABLE = 'Unavailable';
const count = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

type CheckState = { readonly mint: string; readonly data: SwapTokenMarketCheck | null };

export function TokenDetailsScreen() {
  const { mint: routeMint } = useLocalSearchParams<{ mint: string }>();
  const mint = isSwapMint(routeMint) ? routeMint : null;
  const router = useRouter();
  const gutter = useContentGutter();
  const config = readAppConfig();
  const origin = config.ok ? config.value.api.origin : null;
  const { signer } = useTradingSession();
  const seed = useMemo(() => readTokenDetailsSelection(mint), [mint]);
  const lookup = useSearchTokens(seed === null ? origin : null, '', mint, signer);
  const [state, setState] = useState<CheckState | null>(null);
  const trading = useRef(false);

  useFocusEffect(useCallback(() => {
    trading.current = false;
    if (origin === null || mint === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const data = await fetchSwapTokenMarketCheck(origin, mint, controller.signal, 'details');
        if (!controller.signal.aborted) setState({ mint, data });
      } catch {
        if (!controller.signal.aborted) {
          setState((previous) => previous?.mint === mint && previous.data !== null &&
            Date.now() - previous.data.asOfMs < MAX_CHECK_AGE_MS ? previous : { mint, data: null });
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), REFRESH_MS);
      }
    };
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [origin, mint]));

  const current = state?.mint === mint ? state : null;
  const data = current?.data ?? null;
  const token = seed ?? lookup.tokens[0] ?? data?.token ?? null;
  const loading = origin !== null && mint !== null && current === null;
  const trade = () => {
    if (token === null || trading.current) return;
    trading.current = true;
    router.dismissTo('/home');
    openTokenSwap(token);
  };
  const column = [styles.column, { paddingHorizontal: gutter }];

  return (
    <AppScreen
      footer={(
        <View style={[column, styles.footer]}>
          <ChunkyButton accessibilityHint="Opens Swap with this token selected" disabled={token === null} label="Trade" onPress={trade} />
        </View>
      )}
    >
      <View style={[column, styles.content]}>
        <NewsScreenHeader title="Token details" fallback="/home" />
        {mint === null ? null : (
          <View style={styles.card}>
            {token === null ? null : (
              <View style={styles.identity}>
                <TokenLogo size={dp(48)} url={token.imageUrl} />
                <View style={styles.identityText}>
                  <Text accessibilityRole="header" style={styles.symbol}>{token.symbol}</Text>
                  {token.name && token.name !== token.symbol ? <Text style={styles.label}>{token.name}</Text> : null}
                </View>
              </View>
            )}
            <Text style={styles.label}>Solana mint address</Text>
            <Text selectable style={styles.caption}>{mint}</Text>
          </View>
        )}
        {data === null ? (
          <Text accessibilityLiveRegion="polite" style={styles.label}>
            {loading ? 'Loading token details…' : mint === null ? 'Invalid Solana mint address.' : 'Token details are unavailable.'}
          </Text>
        ) : <TokenFacts data={data} />}
      </View>
    </AppScreen>
  );
}

function TokenFacts({ data }: { readonly data: SwapTokenMarketCheck }) {
  const pool = data.topPool;
  const liquidity = pool?.liquidityUsd ?? null;
  const opened = pool?.createdAtMs ?? null;
  const buys = pool?.buys1h ?? null;
  const sells = pool?.sells1h ?? null;
  const volume = data.recentTradeVolume;
  return (
    <>
      <DetailGroup title="Liquidity and pool age">
        {pool?.name ? <Text style={styles.caption}>Most liquid tracked pool · {pool.name}</Text> : null}
        <DetailRow label="Pool liquidity" value={liquidity === null ? UNAVAILABLE : formatLiquidity(liquidity)} />
        <DetailRow label="Pool opened" value={opened === null ? UNAVAILABLE : poolAge(opened, data.asOfMs)} />
      </DetailGroup>
      <DetailGroup title="Token controls">
        <DetailRow label="Mint authority" value={authorityLabel(data.mintAuthority)} />
        {data.mintAuthority === true ? <Text style={styles.caption}>More tokens can be minted.</Text> : null}
        <DetailRow label="Freeze authority" value={authorityLabel(data.freezeAuthority)} />
        {data.freezeAuthority === true ? <Text style={styles.caption}>Token accounts can be frozen.</Text> : null}
        <DetailRow label="Top 10 holders" value={data.top10Pct === null ? UNAVAILABLE : percent.format(data.top10Pct / 100)} />
        {data.top10Pct === null ? null : (
          <Text style={styles.caption}>
            Share of supply. May include liquidity pools and custodians.
            {data.holdersAsOfMs == null ? '' : ` As of ${day.format(data.holdersAsOfMs)}.`}
          </Text>
        )}
      </DetailGroup>
      <DetailGroup title="Buy and sell activity">
        <Text style={styles.caption}>Last hour in the same pool</Text>
        <DetailRow label="Buys" value={buys === null ? UNAVAILABLE : count.format(buys)} />
        <DetailRow label="Sells" value={sells === null ? UNAVAILABLE : count.format(sells)} />
        {volume == null ? null : (
          <>
            <Text style={styles.caption}>Volume from up to 300 recent trades in that hour</Text>
            <DetailRow label="Buy volume" value={formatCompactUsd(amountFromBaseUnits(BigInt(volume.buyUsdMicros), 6))} />
            <DetailRow label="Sell volume" value={formatCompactUsd(amountFromBaseUnits(BigInt(volume.sellUsdMicros), 6))} />
          </>
        )}
      </DetailGroup>
      <Text style={styles.caption}>Data from CoinGecko</Text>
    </>
  );
}

function DetailGroup({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
      {children}
    </View>
  );
}

function DetailRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function authorityLabel(enabled: boolean | null | undefined): string {
  if (enabled === true) return 'Enabled';
  if (enabled === false) return 'Disabled';
  return UNAVAILABLE;
}

function formatLiquidity(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  const amount = parseAmount(`${whole}.${fraction.slice(0, 6)}`, 6);
  return amount.baseUnits === 0n && /[1-9]/u.test(value) ? '<$0.01' : formatCompactUsd(amount);
}

function poolAge(opened: number, asOf: number): string {
  const hours = Math.floor((asOf - opened) / 3_600_000);
  if (hours < 1) return '<1 hour ago';
  if (hours < 24) return `${count.format(hours)} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `${count.format(days)} ${days === 1 ? 'day' : 'days'} ago`;
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  content: { gap: spacing.md, paddingBottom: spacing.md },
  footer: { paddingTop: spacing.sm, paddingBottom: spacing.sm },
  card: { gap: spacing.sm, padding: spacing.md, borderRadius: radii.lg, backgroundColor: light.sheet },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  identityText: { flex: 1 },
  symbol: { ...typography.cardHeading, color: light.text },
  heading: { ...typography.checkSection, color: light.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.xs },
  label: { ...typography.checkLabel, flexShrink: 1, color: light.textSecondary },
  value: { ...typography.rowFigure, flexShrink: 1, color: light.text },
  caption: { ...typography.caption, color: light.textSecondary },
});
