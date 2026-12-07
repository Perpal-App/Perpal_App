import { NATIVE_MINT } from '@solana/spl-token';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { readSwapMintAuthorities } from '@/integrations/solana/stablecoinSwapBalances';
import { fetchSwapTokenMarketCheck } from '@/integrations/solana/swapTokenCatalog';
import type { SwapTokenMarketCheck } from '@/integrations/solana/swapTokenCatalogProtocol';
import { light, spacing, typography } from '@/theme/tokens';

type Authorities = Awaited<ReturnType<typeof readSwapMintAuthorities>>;
const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function SwapTokenCheckDetails({ mint, origin, rpcUrl, signer, liquidity }: {
  readonly mint: string;
  readonly origin: string | null;
  readonly rpcUrl: string | null;
  readonly signer: GatewayRequestSigner | null;
  readonly liquidity: number | null;
}) {
  const [market, setMarket] = useState<SwapTokenMarketCheck | null>(null);
  const [authorities, setAuthorities] = useState<Authorities | null>(null);
  const [loading, setLoading] = useState(origin !== null);
  const [permissionLoading, setPermissionLoading] = useState(rpcUrl !== null && signer !== null);
  const nativeSol = mint === NATIVE_MINT.toBase58();
  useEffect(() => {
    if (origin === null) return;
    const controller = new AbortController();
    void fetchSwapTokenMarketCheck(origin, mint, controller.signal).then((value) => {
      if (!controller.signal.aborted) setMarket(value);
    }).catch(() => undefined).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [mint, origin]);
  useEffect(() => {
    if (nativeSol || rpcUrl === null || signer === null) return;
    const controller = new AbortController();
    void readSwapMintAuthorities({ mint, rpcUrl, signer, signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) setAuthorities(value);
    }).catch(() => undefined).finally(() => {
      if (!controller.signal.aborted) setPermissionLoading(false);
    });
    return () => controller.abort();
  }, [mint, nativeSol, rpcUrl, signer]);

  const pool = market?.topPool;
  return (
    <View style={styles.details}>
      {liquidity === null ? (pool?.liquidityUsd == null ? null : (
        <Text style={styles.fact}>Top pool liquidity · {usd.format(Number(pool.liquidityUsd))}</Text>
      )) : <Text style={styles.fact}>Tracked pool liquidity · {usd.format(liquidity)}</Text>}
      {pool?.createdAtMs == null ? null : <Text style={styles.fact}>Top pool opened {date.format(pool.createdAtMs)}</Text>}
      {pool?.sells1h == null || pool.buys1h === null ? null : (
        <Text style={styles.fact}>Token trades in top pool, past hour · {pool.buys1h} buys · {pool.sells1h} sells</Text>
      )}
      {market?.top10Pct == null ? null : (
        <Text style={styles.fact}>Top 10 holders · {percent.format(market.top10Pct / 100)} of supply</Text>
      )}
      {loading ? <Text style={styles.fact}>Loading CoinGecko pool and holder data…</Text>
        : pool == null && market?.top10Pct == null ? <Text style={styles.fact}>Pool and holder details unavailable.</Text> : null}
      {nativeSol ? null : authorities === null ? (
        <Text style={styles.fact}>{permissionLoading ? 'Checking token permissions…' : 'Token permissions unavailable.'}</Text>
      ) : (
        <>
          <Text style={styles.fact}>{authorities.canMint ? 'Mint authority can issue more tokens.' : 'Mint authority disabled.'}</Text>
          <Text style={styles.fact}>{authorities.canFreeze ? 'Freeze authority can freeze token accounts.' : 'Freeze authority disabled.'}</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  details: { gap: spacing.xxs },
  fact: { ...typography.caption, color: light.textSecondary },
});
