import { NATIVE_MINT, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { readAppConfig } from '@/config/appConfig';
import {
  valueTokenHoldingsUsd,
  type TokenHolding,
} from '@/domain/money/tokenValuation';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  signedSolanaRpcBatch,
  type SignedRpcBatchResult,
} from '@/integrations/api/signedSolanaRpc';
import {
  fetchTokenPrices,
  type TokenPriceBatch,
} from '@/integrations/market-data/tokenPrices';
import {
  fetchTokenMetadata,
  type TokenMetadataMap,
} from '@/integrations/solana/tokenMetadata';
import {
  cachedBalances,
  rememberWallet,
  sharedWalletData as shared,
} from '@/features/account/hooks/walletBalanceCache';
import {
  associatedTokenAmount,
  mergeHoldings,
  object,
  tokenHoldings,
} from '@/features/account/hooks/walletBalanceParsing';

export type WalletValuation = {
  readonly source: 'Jupiter Price API V3';
  readonly timestampMs: number;
  readonly unpricedAssetCount: number;
  readonly usdBaseUnits: bigint;
};

export type WalletBalance = {
  readonly holdings: readonly TokenHolding[];
  readonly observedAtMs: number;
  readonly ownerAddress: string;
  readonly solLamports: bigint;
  /** Spendable balance in the wallet's canonical token account. Full holdings remain in `holdings`. */
  readonly usdcBaseUnits: bigint;
  readonly usdtBaseUnits: bigint;
  readonly valuation: WalletValuation | null;
};

export type WalletBalances = {
  readonly tradingWallet: WalletBalance | null;
  readonly mainWallet: WalletBalance | null;
  readonly tokenMetadata: TokenMetadataMap;
};

type RawWalletBalance = Omit<WalletBalance, 'valuation'>;

type BalanceStatus = 'idle' | 'loading' | 'ready' | 'error';
const REFRESH_INTERVAL_MS = 30_000;
const FOCUS_REUSE_MS = 15_000;
const PRICE_REFRESH_INTERVAL_MS = 60_000;
const PRICE_CACHE_MAX_AGE_MS = 120_000;
const STARTUP_RETRY_LIMIT = 3;
const STARTUP_RETRY_MS = 1_000;
export function useWalletBalances(input: {
  readonly tradingAddress: string | null;
  readonly mainAddress: string | null;
  readonly signer: GatewayRequestSigner | null;
}) {
  const [initial] = useState(() => cachedBalances(input.tradingAddress, input.mainAddress));
  const [balances, setBalances] = useState<WalletBalances | null>(initial?.balances ?? null);
  const [status, setStatus] = useState<BalanceStatus>(initial === null ? 'idle' : 'ready');
  const [refreshRevision, setRefreshRevision] = useState(0);
  const hasBalances = useRef(initial !== null);
  const balanceUpdatedAtMs = useRef(initial?.atMs ?? 0);
  const balancesRef = useRef<WalletBalances | null>(initial?.balances ?? null);
  const pricingRef = useRef<TokenPriceBatch | null>(shared.pricing);
  const metadataRef = useRef<TokenMetadataMap>(shared.metadata);
  const forceRefresh = useRef(false);
  const refresh = useCallback(() => {
    forceRefresh.current = true;
    setRefreshRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    // On a wallet change, start from that wallet's last read if there is one rather than from nothing.
    const cached = cachedBalances(input.tradingAddress, input.mainAddress);
    hasBalances.current = cached !== null;
    balanceUpdatedAtMs.current = cached?.atMs ?? 0;
    balancesRef.current = cached?.balances ?? null;
    setBalances(cached?.balances ?? null);
    setStatus(
      cached !== null
        ? 'ready'
        : (input.tradingAddress !== null || input.mainAddress !== null) && input.signer !== null
          ? 'loading'
          : 'idle',
    );
  }, [input.tradingAddress, input.mainAddress, input.signer]);

  useFocusEffect(
    useCallback(() => {
      const config = readAppConfig();
      const signer = input.signer;
      if (
        !config.ok ||
        (input.tradingAddress === null && input.mainAddress === null) ||
        signer === null
      ) {
        return undefined;
      }

      let active = true;
      let controller: AbortController | null = null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let startupFailures = 0;

      const load = async () => {
        controller?.abort();
        controller = new AbortController();
        if (!hasBalances.current) setStatus('loading');

        try {
          const [mainResult, tradingResult] = await Promise.allSettled([
            input.mainAddress === null
              ? Promise.resolve(null)
              : readWalletBalance(
                  input.mainAddress,
                  signer,
                  config.value.api.rpcUrl,
                  config.value.perps.usdcMint,
                  config.value.perps.usdtMint,
                  controller.signal,
                ),
            input.tradingAddress === null
              ? Promise.resolve(null)
              : readWalletBalance(
                  input.tradingAddress,
                  signer,
                  config.value.api.rpcUrl,
                  config.value.perps.usdcMint,
                  config.value.perps.usdtMint,
                  controller.signal,
                ),
          ]);
          const previous = balancesRef.current;
          const mainWallet = resolvedWallet(mainResult, previous?.mainWallet ?? null);
          const tradingWallet = resolvedWallet(tradingResult, previous?.tradingWallet ?? null);
          if (mainWallet === null && tradingWallet === null) {
            throw firstRejected(mainResult, tradingResult);
          }
          const cachedPricing = currentPricing(pricingRef.current);

          if (active) {
            startupFailures = 0;
            hasBalances.current = true;
            balanceUpdatedAtMs.current = Date.now();
            const raw = {
              mainWallet: walletWithPricing(mainWallet, cachedPricing),
              tradingWallet: walletWithPricing(tradingWallet, cachedPricing),
              tokenMetadata: metadataRef.current,
            };
            balancesRef.current = raw;
            rememberWallet(input.mainAddress, raw.mainWallet, balanceUpdatedAtMs.current);
            rememberWallet(input.tradingAddress, raw.tradingWallet, balanceUpdatedAtMs.current);
            setBalances(raw);
            setStatus('ready');
          }

          const holdings = [
            ...(mainWallet?.holdings ?? []),
            ...(tradingWallet?.holdings ?? []),
          ];
          const hasNativeSol = (mainWallet?.solLamports ?? 0n) > 0n
            || (tradingWallet?.solLamports ?? 0n) > 0n;
          const nativeMint = NATIVE_MINT.toBase58();
          const [pricing, metadata] = await Promise.all([
            pricingRef.current !== null &&
              Date.now() - pricingRef.current.timestampMs < PRICE_REFRESH_INTERVAL_MS
              ? Promise.resolve(null)
              : fetchTokenPrices(
              uniqueMints([
                ...holdings,
                ...(hasNativeSol
                  ? [{ mint: nativeMint, baseUnits: 1n, decimals: 9 }]
                  : []),
              ]),
              config.value.api.tokenPricesUrl,
              controller.signal,
            ).catch((cause) => {
              if (active && !controller?.signal.aborted) {
                logWalletBalanceFailure(cause, startupFailures + 1, 'pricing');
              }
              return null;
            }),
            fetchTokenMetadata(
              // The three the app trades are requested unconditionally, where SOL and USDT used to
              // arrive only if the wallet happened to hold some right now. History outlives holdings:
              // a swap that sold an entire USDT balance leaves a row whose token no longer appears in
              // `holdings`, and that row had no logo to show. Asking for them always costs no extra
              // request — same batched `getAssetBatch`, three more ids in a hundred-id batch, and the
              // module cache serves them for 24 hours after the first call.
              uniqueMintStrings([
                ...holdings.map((holding) => holding.mint),
                nativeMint,
                config.value.perps.usdcMint,
                config.value.perps.usdtMint,
              ]),
              config.value.api.rpcUrl,
              signer,
              controller.signal,
            ).catch((cause) => {
              if (active && !controller?.signal.aborted) {
                logWalletBalanceFailure(cause, startupFailures + 1, 'metadata');
              }
              return null;
            }),
          ]);

          if (active) {
            if (pricing !== null) {
              pricingRef.current = pricing;
              shared.pricing = pricing;
            }
            if (metadata !== null) {
              metadataRef.current = metadata;
              shared.metadata = metadata;
            }
            const valued = {
              mainWallet: walletWithPricing(mainWallet, pricing ?? cachedPricing),
              tradingWallet: walletWithPricing(tradingWallet, pricing ?? cachedPricing),
              tokenMetadata: metadataRef.current,
            };
            balancesRef.current = valued;
            rememberWallet(input.mainAddress, valued.mainWallet, balanceUpdatedAtMs.current);
            rememberWallet(input.tradingAddress, valued.tradingWallet, balanceUpdatedAtMs.current);
            setBalances(valued);
          }
        } catch (cause) {
          if (active && !controller.signal.aborted && !hasBalances.current) {
            startupFailures += 1;
            setStatus(startupFailures >= STARTUP_RETRY_LIMIT ? 'error' : 'loading');
            logWalletBalanceFailure(cause, startupFailures, 'wallets');
          }
        } finally {
          if (active) {
            const delay = hasBalances.current || startupFailures >= STARTUP_RETRY_LIMIT
              ? REFRESH_INTERVAL_MS
              : STARTUP_RETRY_MS * startupFailures;
            timer = setTimeout(() => void load(), delay);
          }
        }
      };

      const ageMs = Date.now() - balanceUpdatedAtMs.current;
      const forced = forceRefresh.current;
      forceRefresh.current = false;
      if (!forced && hasBalances.current && ageMs < FOCUS_REUSE_MS) {
        timer = setTimeout(() => void load(), Math.max(0, REFRESH_INTERVAL_MS - ageMs));
      } else {
        void load();
      }
      return () => {
        active = false;
        controller?.abort();
        if (timer !== undefined) clearTimeout(timer);
      };
    }, [input.tradingAddress, input.mainAddress, input.signer, refreshRevision]),
  );

  return { balances, refresh, status };
}

function logWalletBalanceFailure(
  cause: unknown,
  attempt: number,
  scope: 'metadata' | 'pricing' | 'wallets',
): void {
  if (!__DEV__) return;
  const value = typeof cause === 'object' && cause !== null
    ? cause as {
        readonly code?: unknown;
        readonly name?: unknown;
        readonly status?: unknown;
        readonly traceId?: unknown;
      }
    : null;
  console.warn('[Perpal wallet balances failed]', {
    attempt,
    scope,
    errorCode: typeof value?.code === 'string' ? value.code : 'unknown',
    errorName: cause instanceof Error ? cause.name : typeof value?.name === 'string' ? value.name : typeof cause,
    ...(typeof value?.status === 'number' && Number.isInteger(value.status)
      ? { status: value.status }
      : {}),
    ...(typeof value?.traceId === 'string' ? { traceId: value.traceId } : {}),
  });
}

function resolvedWallet(
  result: PromiseSettledResult<RawWalletBalance | null>,
  previous: WalletBalance | null,
): RawWalletBalance | WalletBalance | null {
  return result.status === 'fulfilled' ? result.value : previous;
}

function firstRejected(
  ...results: readonly PromiseSettledResult<RawWalletBalance | null>[]
): unknown {
  return results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    ?.reason ?? new Error('Wallet balances are unavailable.');
}

async function readWalletBalance(
  owner: string,
  signer: GatewayRequestSigner,
  rpcUrl: string,
  usdcMint: string,
  usdtMint: string,
  signal: AbortSignal,
): Promise<RawWalletBalance> {
  // One signed gateway envelope per wallet instead of three independently hashed, signed and posted
  // requests. The gateway preserves one result/error per entry, so a malformed balance still fails this
  // wallet without coupling it to the other wallet's parallel batch.
  const results = await signedSolanaRpcBatch<unknown>({
    requests: [
      {
        method: 'getBalance',
        params: [owner, { commitment: 'confirmed' }],
      },
      {
        method: 'getTokenAccountsByOwner',
        params: [
          owner,
          { programId: TOKEN_PROGRAM_ID.toBase58() },
          { commitment: 'confirmed', encoding: 'jsonParsed' },
        ],
      },
      {
        method: 'getTokenAccountsByOwner',
        params: [
          owner,
          { programId: TOKEN_2022_PROGRAM_ID.toBase58() },
          { commitment: 'confirmed', encoding: 'jsonParsed' },
        ],
      },
    ],
    rpcUrl,
    signal,
    signer,
  });
  const sol = object(batchValue(results[0])).value;
  if (!Number.isSafeInteger(sol) || Number(sol) < 0) {
    throw new Error('SOL balance is invalid.');
  }

  const tokenAccounts = [
    ...tokenHoldings(batchValue(results[1]), owner),
    ...tokenHoldings(batchValue(results[2]), owner),
  ];
  const holdings = mergeHoldings(tokenAccounts);
  return {
    holdings,
    observedAtMs: Date.now(),
    ownerAddress: owner,
    solLamports: BigInt(Number(sol)),
    usdcBaseUnits: associatedTokenAmount(tokenAccounts, owner, usdcMint),
    usdtBaseUnits: associatedTokenAmount(tokenAccounts, owner, usdtMint),
  };
}

function batchValue(result: SignedRpcBatchResult<unknown> | undefined): unknown {
  if (result === undefined) throw new Error('Wallet balance response is incomplete.');
  if (!result.ok) throw result.error;
  return result.value;
}

function uniqueMints(holdings: readonly TokenHolding[]): readonly string[] {
  return [...new Set(holdings.map((holding) => holding.mint))];
}

function uniqueMintStrings(mints: readonly string[]): readonly string[] {
  return [...new Set(mints)];
}

function withValuation(
  wallet: RawWalletBalance,
  pricing: TokenPriceBatch,
): WalletBalance {
  const valuation = valueTokenHoldingsUsd(
    mergeHoldings([
      ...wallet.holdings,
      ...(wallet.solLamports === 0n
        ? []
        : [{ mint: NATIVE_MINT.toBase58(), baseUnits: wallet.solLamports, decimals: 9 }]),
    ]),
    pricing.prices,
  );
  return {
    ...wallet,
    valuation: {
      ...valuation,
      source: 'Jupiter Price API V3',
      timestampMs: pricing.timestampMs,
    },
  };
}

function walletWithPricing(
  wallet: RawWalletBalance | WalletBalance | null,
  pricing: TokenPriceBatch | null,
): WalletBalance | null {
  if (wallet === null) return null;
  if (pricing !== null) return withValuation(wallet, pricing);
  return { ...wallet, valuation: null };
}

function currentPricing(pricing: TokenPriceBatch | null): TokenPriceBatch | null {
  return pricing !== null && Date.now() - pricing.timestampMs <= PRICE_CACHE_MAX_AGE_MS
    ? pricing
    : null;
}
