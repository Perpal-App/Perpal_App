import { NATIVE_MINT, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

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
  subscribeWalletBalanceRefresh,
} from '@/features/account/hooks/walletBalanceCache';
import {
  associatedTokenAmount,
  mergeHoldings,
  object,
  tokenHoldings,
} from '@/features/account/hooks/walletBalanceParsing';

export type WalletValuation = {
  readonly source: 'Jupiter Price API V3';
  readonly prices: TokenPriceBatch['prices'];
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
const PORTFOLIO_REFRESH_INTERVAL_MS = 3_000;
const FOCUS_REUSE_MS = 15_000;
const PRICE_REFRESH_INTERVAL_MS = 60_000;
const PRICE_CACHE_MAX_AGE_MS = 120_000;
const STARTUP_RETRY_LIMIT = 3;
const STARTUP_RETRY_MS = 1_000;
export function useWalletBalances(input: {
  readonly tradingAddress: string | null;
  readonly mainAddress: string | null;
  readonly signer: GatewayRequestSigner | null;
  readonly watchMainWallet?: boolean;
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

  useEffect(() => subscribeWalletBalanceRefresh((address) => {
    if (address === input.mainAddress || address === input.tradingAddress) refresh();
  }), [input.mainAddress, input.tradingAddress, refresh]);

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
      let foreground = AppState.currentState === null || AppState.currentState === 'active';
      let controller: AbortController | null = null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let startupFailures = 0;

      const load = async () => {
        if (!foreground || controller !== null) return;
        const request = new AbortController();
        controller = request;
        const isCurrent = () => active && !request.signal.aborted;
        if (!hasBalances.current) setStatus('loading');

        try {
          const previous = balancesRef.current;
          const previousTrading = previous?.tradingWallet ?? null;
          const reuseTrading = input.watchMainWallet && previousTrading !== null &&
            Date.now() - previousTrading.observedAtMs < REFRESH_INTERVAL_MS;
          const [mainResult, tradingResult] = await Promise.allSettled([
            input.mainAddress === null
              ? Promise.resolve(null)
              : readWalletBalance(
                  input.mainAddress,
                  signer,
                  config.value.api.rpcUrl,
                  config.value.perps.usdcMint,
                  config.value.perps.usdtMint,
                  request.signal,
                ),
            input.tradingAddress === null || reuseTrading
              ? Promise.resolve(input.tradingAddress === null ? null : previousTrading)
              : readWalletBalance(
                  input.tradingAddress,
                  signer,
                  config.value.api.rpcUrl,
                  config.value.perps.usdcMint,
                  config.value.perps.usdtMint,
                  request.signal,
                ),
          ]);
          if (!isCurrent()) return;
          const mainWallet = resolvedWallet(mainResult, previous?.mainWallet ?? null);
          const tradingWallet = resolvedWallet(tradingResult, previous?.tradingWallet ?? null);
          if (mainWallet === null && tradingWallet === null) {
            throw firstRejected(mainResult, tradingResult);
          }
          const publish = () => {
            if (!isCurrent()) return;
            const pricing = currentPricing(pricingRef.current);
            const raw = {
              mainWallet: walletWithPricing(mainWallet, pricing),
              tradingWallet: walletWithPricing(tradingWallet, pricing),
              tokenMetadata: metadataRef.current,
            };
            balancesRef.current = raw;
            rememberWallet(input.mainAddress, raw.mainWallet, balanceUpdatedAtMs.current);
            rememberWallet(input.tradingAddress, raw.tradingWallet, balanceUpdatedAtMs.current);
            setBalances(raw);
          };
          startupFailures = 0;
          hasBalances.current = true;
          balanceUpdatedAtMs.current = Date.now();
          publish();
          setStatus('ready');

          // Warm SOL and stablecoin prices before there's a balance. A fresh batch only counts for
          // mints it was asked to price, including those Jupiter couldn't price at the time.
          const mints = uniqueMintStrings([
            ...(mainWallet?.holdings.map((holding) => holding.mint) ?? []),
            ...(tradingWallet?.holdings.map((holding) => holding.mint) ?? []),
            NATIVE_MINT.toBase58(),
            config.value.perps.usdcMint,
            config.value.perps.usdtMint,
          ]);
          const cachedPricing = currentPricing(pricingRef.current);
          const pricedRecently = cachedPricing !== null &&
            Date.now() - cachedPricing.timestampMs < PRICE_REFRESH_INTERVAL_MS &&
            mints.every((mint) => cachedPricing.requestedMints.has(mint));
          await Promise.all([
            pricedRecently ? Promise.resolve() : fetchTokenPrices(mints, config.value.api.tokenPricesUrl, request.signal)
              .then((pricing) => {
                if (!isCurrent()) return;
                pricingRef.current = pricing;
                shared.pricing = pricing;
                publish();
              })
              .catch((cause) => {
                if (isCurrent()) logWalletBalanceFailure(cause, 1, 'pricing');
              }),
            fetchTokenMetadata(
              mints,
              config.value.api.rpcUrl,
              signer,
              request.signal,
            ).then((metadata) => {
              if (!isCurrent()) return;
              const previousMetadata = metadataRef.current;
              if (metadata.size === previousMetadata.size &&
                [...metadata].every(([mint, value]) => previousMetadata.get(mint) === value)) return;
              metadataRef.current = metadata;
              shared.metadata = metadata;
              publish();
            }).catch((cause) => {
              if (isCurrent()) logWalletBalanceFailure(cause, 1, 'metadata');
            }),
          ]);
        } catch (cause) {
          if (isCurrent() && !hasBalances.current) {
            startupFailures += 1;
            setStatus(startupFailures >= STARTUP_RETRY_LIMIT ? 'error' : 'loading');
            logWalletBalanceFailure(cause, startupFailures, 'wallets');
          }
        } finally {
          if (controller === request) controller = null;
          if (isCurrent() && foreground) {
            const delay = hasBalances.current || startupFailures >= STARTUP_RETRY_LIMIT
              ? input.watchMainWallet ? PORTFOLIO_REFRESH_INTERVAL_MS : REFRESH_INTERVAL_MS
              : STARTUP_RETRY_MS * startupFailures;
            timer = setTimeout(() => void load(), delay);
          }
        }
      };

      const ageMs = Date.now() - balanceUpdatedAtMs.current;
      const forced = forceRefresh.current;
      forceRefresh.current = false;
      if (!input.watchMainWallet && !forced && hasBalances.current && ageMs < FOCUS_REUSE_MS) {
        timer = setTimeout(() => void load(), Math.max(0, REFRESH_INTERVAL_MS - ageMs));
      } else {
        void load();
      }
      const appState = AppState.addEventListener('change', (state) => {
        const wasForeground = foreground;
        foreground = state === 'active';
        if (foreground === wasForeground) return;
        clearTimeout(timer);
        if (foreground) void load();
        else {
          controller?.abort();
          controller = null;
        }
      });
      return () => {
        active = false;
        controller?.abort();
        if (timer !== undefined) clearTimeout(timer);
        appState.remove();
      };
    }, [input.tradingAddress, input.mainAddress, input.signer, input.watchMainWallet, refreshRevision]),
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
      prices: pricing.prices,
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
