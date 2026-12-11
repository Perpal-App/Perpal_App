import { NATIVE_MINT } from '@solana/spl-token';
import { useEffect, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { readSwapMintAuthorities } from '@/integrations/solana/stablecoinSwapBalances';
import { fetchSwapTokenMarketCheck } from '@/integrations/solana/swapTokenCatalog';
import type { SwapTokenMarketCheck } from '@/integrations/solana/swapTokenCatalogProtocol';
import type { SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';

type Authorities = Awaited<ReturnType<typeof readSwapMintAuthorities>>;
/** A read for one mint. Tagged with its mint so a read for the previous token is never shown for this one. */
type Read<T> = { readonly mint: string; readonly value: T | null };
/** A failed read tries again after 2 s and then 4 s before the check gives up on that source. */
const RETRY_DELAYS_MS = [2_000, 4_000] as const;
const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

/** Liquidity and holder concentration, plus warnings for active mint or freeze authorities. */
export function useSwapTokenChecks({ mint, origin, rpcUrl, signer, liquidity }: {
  readonly mint: string;
  readonly origin: string | null;
  readonly rpcUrl: string | null;
  readonly signer: GatewayRequestSigner | null;
  readonly liquidity: number | null;
}): readonly SwapCheckRow[] {
  const [marketRead, setMarketRead] = useState<Read<SwapTokenMarketCheck> | null>(null);
  const [authorityRead, setAuthorityRead] = useState<Read<Authorities> | null>(null);
  const nativeSol = mint === NATIVE_MINT.toBase58();
  useEffect(() => {
    if (origin === null) return;
    const controller = new AbortController();
    void withRetries(() => fetchSwapTokenMarketCheck(origin, mint, controller.signal), controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setMarketRead({ mint, value });
      });
    return () => controller.abort();
  }, [mint, origin]);
  useEffect(() => {
    if (nativeSol || rpcUrl === null || signer === null) return;
    const controller = new AbortController();
    void withRetries(() => readSwapMintAuthorities({ mint, rpcUrl, signer, signal: controller.signal }), controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setAuthorityRead({ mint, value });
      });
    return () => controller.abort();
  }, [mint, nativeSol, rpcUrl, signer]);

  const loading = origin !== null && marketRead?.mint !== mint;
  const market = marketRead?.mint === mint ? marketRead.value : null;
  const authorities = authorityRead?.mint === mint ? authorityRead.value : null;
  const pool = market?.topPool;
  const rows: SwapCheckRow[] = [];
  const liquidityUsd = liquidity ?? (pool?.liquidityUsd == null ? null : Number(pool.liquidityUsd));
  if (liquidityUsd !== null) rows.push({ id: 'pool', icon: 'pool', label: 'Liquidity', value: compactUsd(liquidityUsd) });
  else if (loading) rows.push({ id: 'pool', icon: 'pool', label: 'Liquidity', value: null });
  if (market?.top10Pct != null) {
    rows.push({ id: 'holders', icon: 'crown', label: 'Top 10 holders', value: percent.format(market.top10Pct / 100) });
  } else if (loading) rows.push({ id: 'holders', icon: 'crown', label: 'Top 10 holders', value: null });
  if (authorities?.canMint) {
    rows.push({ id: 'mint', icon: 'shield', label: 'Mint authority', value: 'Enabled', tone: 'down' });
  }
  if (authorities?.canFreeze) {
    rows.push({ id: 'freeze', icon: 'freeze', label: 'Freeze authority', value: 'Enabled', tone: 'down' });
  }
  return rows;
}

/**
 * One read with two bounded retries, so a single dropped request (a rate limit, a slow upstream) does
 * not leave the checks empty for the whole time the card is open. Resolves to null once it gives up or
 * the read is cancelled.
 */
async function withRetries<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T | null> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch {
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined || signal.aborted) return null;
      const waited = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(true), delay);
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(false); }, { once: true });
      });
      if (!waited) return null;
    }
  }
}

const STEPS = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const;

/** A figure in a few characters, rounded down: `1.9B`, `845K`; null when it is under a thousand. */
function abbreviate(value: number): string | null {
  for (const [size, suffix] of STEPS) {
    if (value >= size) return `${(Math.floor((value / size) * 10) / 10).toFixed(1).replace(/\.0$/u, '')}${suffix}`;
  }
  return null;
}

/** A dollar figure in a few characters: `$1.9B`, `$845K`. */
function compactUsd(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '--';
  const short = abbreviate(value);
  return short === null ? usd.format(value) : `$${short}`;
}

