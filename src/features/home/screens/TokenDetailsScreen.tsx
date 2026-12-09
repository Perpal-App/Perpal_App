import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatCompactTokenPrice, formatCompactUsd, parseAmount } from '@/domain/money/amount';
import { TokenBanner } from '@/features/home/components/TokenBanner';
import { TokenProfileHeader } from '@/features/home/components/TokenProfileHeader';
import { TokenProfileNews } from '@/features/home/components/TokenProfileNews';
import { useSearchTokens } from '@/features/home/hooks/useSearchTokens';
import { readTokenDetailsSelection } from '@/features/home/tokenDetailsSelection';
import { DetailGroup, DetailRow, DetailsSkeleton, PoolRow, StatGrid, TradeSplit, type PillTone, type Stat } from '@/features/home/components/TokenDetailsParts';
import { useSwapTokenHistory } from '@/features/portfolio/public';
import { NATIVE_MINT } from '@solana/spl-token';
import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';
import { fetchSwapTokenContext, fetchSwapTokenMarketCheck } from '@/integrations/solana/swapTokenCatalog';
import type { SwapTokenMarketCheck, SwapTokenMarketContext } from '@/integrations/solana/swapTokenCatalogProtocol';
import { openTokenSwap } from '@/storage/actionCard';
import { colors, layout, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const REFRESH_MS = 60_000;
const MAX_CHECK_AGE_MS = 180_000;
const UNAVAILABLE = 'Unavailable';
const count = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });
const SOL_MINT = NATIVE_MINT.toBase58();

type CheckState = { readonly mint: string; readonly data: SwapTokenMarketCheck | null };
type MarketState = { readonly mint: string; readonly data: SwapTokenMarketContext | null };

export function TokenDetailsScreen() {
  const { mint: routeMint } = useLocalSearchParams<{ mint: string }>();
  const mint = isSwapMint(routeMint) ? routeMint : null;
  const router = useRouter();
  const gutter = useContentGutter();
  const config = readAppConfig();
  const origin = config.ok ? config.value.api.origin : null;
  const { signer } = useTradingSession();
  const seed = useMemo(() => readTokenDetailsSelection(mint), [mint]);
  const [state, setState] = useState<CheckState | null>(null);
  const [marketState, setMarketState] = useState<MarketState | null>(null);
  const trading = useRef(false);

  useFocusEffect(useCallback(() => {
    trading.current = false;
    if (origin === null || mint === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      // The price snapshot may arrive before pools or security checks.
      const market = fetchSwapTokenContext(origin, mint, controller.signal, 'snapshot').then((data) => {
        if (!controller.signal.aborted) setMarketState({ mint, data });
      }).catch(() => {
        if (!controller.signal.aborted) {
          setMarketState((previous) => previous?.mint === mint && previous.data !== null &&
            Date.now() - previous.data.asOfMs < MAX_CHECK_AGE_MS ? previous : { mint, data: null });
        }
      });
      try {
        const data = await fetchSwapTokenMarketCheck(origin, mint, controller.signal, 'details');
        if (!controller.signal.aborted) setState({ mint, data });
      } catch {
        if (!controller.signal.aborted) {
          setState((previous) => previous?.mint === mint && previous.data !== null &&
            Date.now() - previous.data.asOfMs < MAX_CHECK_AGE_MS ? previous : { mint, data: null });
        }
      } finally {
        await market;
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
  const currentMarket = marketState?.mint === mint ? marketState : null;
  const market = currentMarket?.data ?? null;
  const knownToken = seed ?? data?.token ?? market;
  const lookup = useSearchTokens(knownToken === null && currentMarket !== null ? origin : null, '', mint, signer);
  const token = knownToken ?? lookup.tokens[0] ?? null;
  const newsCoinId = data?.profile?.coinGeckoId ?? market?.coinGeckoId ?? null;
  const loading = origin !== null && mint !== null && current === null;
  const trade = () => {
    if (token === null || trading.current) return;
    trading.current = true;
    router.dismissTo('/home');
    openTokenSwap(token);
  };
  const column = [styles.column, { paddingHorizontal: gutter }];
  const history = useSwapTokenHistory(origin, mint ?? '', SOL_MINT, 'chart');
  const pool = data?.topPool ?? null;
  const stats = [
    data?.profile?.holderCount == null ? null : { value: compactCount(data.profile.holderCount), label: 'holders' },
    pool?.liquidityUsd == null ? null : { value: formatLiquidity(pool.liquidityUsd), label: 'deepest pool liquidity' },
    pool?.createdAtMs == null || data === null ? null : { value: shortAge(pool.createdAtMs, data.asOfMs), label: 'pool age' },
  ].filter((stat) => stat !== null);
  return (
    <AppScreen
      footer={(
        <View style={[column, styles.footer]}>
          <ChunkyButton accessibilityHint="Opens Swap with this token selected" disabled={token === null} label="Trade" onPress={trade} />
        </View>
      )}
    >
      <View style={[column, styles.content]}>
        {/* The cover and the profile as one block: the avatar sits half over the cover's foot. */}
        <View>
          <TokenBanner history={history.value} pending={history.pending} />
          {mint === null ? (
            <Text accessibilityLiveRegion="polite" style={styles.message}>That isn’t a valid Solana token address.</Text>
          ) : (
            <TokenProfileHeader
              imageUrl={token?.imageUrl ?? null}
              mint={mint}
              name={token?.name ?? null}
              profile={data?.profile ?? null}
              stats={stats}
              symbol={token?.symbol ?? null}
            />
          )}
          {(history.value?.series.length ?? 0) >= 2 ? <CoinGeckoCredit label="Price history by CoinGecko" /> : null}
        </View>
        {market === null ? null : <TokenMarketSnapshot market={market} />}
        {mint === null ? null : data !== null ? <TokenFacts data={data} />
          : loading ? <DetailsSkeleton />
            : <Text accessibilityLiveRegion="polite" style={styles.message}>Token details are unavailable right now.</Text>}
        {origin === null || newsCoinId === null ? null : <TokenProfileNews coinId={newsCoinId} key={newsCoinId} origin={origin} />}
      </View>
    </AppScreen>
  );
}

function TokenMarketSnapshot({ market }: { readonly market: SwapTokenMarketContext }) {
  const { priceUsd, marketCapUsd, fullyDilutedValueUsd, volume24hUsd, totalSupply } = market;
  if (priceUsd == null && marketCapUsd == null && fullyDilutedValueUsd == null && volume24hUsd == null && totalSupply == null) return null;
  const stats: Stat[] = [
    marketCapUsd == null ? null : { icon: 'pie' as const, label: 'Market cap', value: formatLiquidity(marketCapUsd), tone: 'violet' as const },
    fullyDilutedValueUsd == null ? null : { icon: 'gauge' as const, label: 'FDV', value: formatLiquidity(fullyDilutedValueUsd), tone: 'sky' as const },
    volume24hUsd == null ? null : { icon: 'activity' as const, label: '24h volume', value: formatLiquidity(volume24hUsd), tone: 'green' as const },
    totalSupply == null ? null : { icon: 'coins' as const, label: 'Supply', value: formatLiquidity(totalSupply).replace('$', ''), tone: 'gold' as const },
  ].filter((stat) => stat !== null);
  return (
    <View>
      <StatGrid
        lead={priceUsd == null ? null : { change: market.change24hPct ?? null, label: 'Price', note: market.change24hPct == null ? undefined : '24h change', value: formatPrice(priceUsd) }}
        stats={stats}
        title="Market snapshot"
      />
      <CoinGeckoCredit label="Data provided by CoinGecko" />
    </View>
  );
}

function TokenFacts({ data }: { readonly data: SwapTokenMarketCheck }) {
  const pool = data.topPool;
  const volume = data.recentTradeVolume;
  const top10 = data.top10Pct;
  const profile = data.profile ?? null;
  const pools = data.pools ?? [];
  const score = profile?.trustScore ?? null;
  return (
    <>
      {pools.length === 0 ? null : (
        <DetailGroup title="Liquidity pools">
          {pools.map((entry, index) => (
            <PoolRow
              deepest={index === 0 && pools.length > 1}
              dex={entry.dex}
              dexImageUrl={entry.dexImageUrl ?? null}
              key={entry.address ?? `${entry.dex}:${entry.name ?? ''}:${index}`}
              liquidity={entry.liquidityUsd === null ? UNAVAILABLE : formatLiquidity(entry.liquidityUsd)}
              pair={entry.name}
              volume={entry.volume24hUsd === null ? null : formatLiquidity(entry.volume24hUsd)}
            />
          ))}
        </DetailGroup>
      )}
      <DetailGroup title="Safety">
        {score === null ? null : (
          <DetailRow
            icon="gauge"
            label="Trust score"
            pill={score >= 70 ? 'good' : score >= 40 ? 'warn' : 'bad'}
            value={`${Math.round(score)}/100`}
          />
        )}
        <DetailRow
          icon="shield"
          label="Mint authority"
          note={data.mintAuthority === true ? 'More tokens can be minted' : undefined}
          pill={authorityTone(data.mintAuthority)}
          value={authorityLabel(data.mintAuthority)}
        />
        <DetailRow
          icon="freeze"
          label="Freeze authority"
          note={data.freezeAuthority === true ? 'Token accounts can be frozen' : undefined}
          pill={authorityTone(data.freezeAuthority)}
          value={authorityLabel(data.freezeAuthority)}
        />
        <DetailRow
          icon="crown"
          label="Top 10 holders"
          note={top10 === null ? undefined : 'Pools and custodians included'}
          pill={top10 === null ? 'neutral' : top10 >= 50 ? 'warn' : undefined}
          value={top10 === null ? UNAVAILABLE : percent.format(top10 / 100)}
        />
        {profile?.developerPct == null ? null : (
          <DetailRow
            icon="person"
            label="Creator holds"
            pill={profile.developerPct >= 10 ? 'warn' : undefined}
            value={percent.format(profile.developerPct / 100)}
          />
        )}
      </DetailGroup>
      <View>
        <DetailGroup title="Deepest pool · last hour">
          <TradeSplit
            buyVolume={volume == null ? null : formatCompactUsd(amountFromBaseUnits(BigInt(volume.buyUsdMicros), 6))}
            buys={pool?.buys1h ?? null}
            sellVolume={volume == null ? null : formatCompactUsd(amountFromBaseUnits(BigInt(volume.sellUsdMicros), 6))}
            sells={pool?.sells1h ?? null}
          />
        </DetailGroup>
        <CoinGeckoCredit label="On-chain data provided by GeckoTerminal" provider="GeckoTerminal" />
      </View>
    </>
  );
}
function authorityTone(enabled: boolean | null | undefined): PillTone {
  if (enabled === true) return 'bad';
  if (enabled === false) return 'good';
  return 'neutral';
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

function formatPrice(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  const price = parseAmount(`${whole}.${fraction.slice(0, 18)}`, 18);
  return price.baseUnits === 0n && /[1-9]/u.test(value) ? '<$0.000000000000000001' : formatCompactTokenPrice(price);
}

/** A count in a few characters: `19.9K`, `1.2M`. */
function compactCount(value: number): string {
  for (const [size, suffix] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
    if (value >= size) return `${(Math.floor((value / size) * 10) / 10).toFixed(1).replace(/\.0$/u, '')}${suffix}`;
  }
  return count.format(value);
}
/** An age for the profile's line: `5h`, `30d`, `2y`. */
function shortAge(opened: number, asOf: number): string {
  const hours = Math.max(0, Math.floor((asOf - opened) / 3_600_000));
  if (hours < 24) return hours === 0 ? '<1h' : `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 365 ? `${days}d` : `${Math.floor(days / 365)}y`;
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  // 16 below the screen's top, then 24 between the profile and each group.
  content: { gap: spacing.xl, paddingTop: spacing.xs, paddingBottom: spacing.md },
  footer: { paddingTop: spacing.sm, paddingBottom: spacing.sm },
  // 14 in the secondary ink, 7.1:1 on the page.
  message: { ...typography.bodyCompact, textAlign: 'center', paddingVertical: spacing.lg, color: colors.textSecondary },
});
