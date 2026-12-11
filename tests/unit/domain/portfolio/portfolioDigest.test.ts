import { base58 } from '@scure/base';
import { DIGEST_HOUR_MS, DIGEST_WINDOW_MS } from '@/integrations/solana/portfolioDigestProtocol';
import { JUPITER_SWAP_PROGRAM_ID, LIGHTHOUSE_PROGRAM_ID } from '@/integrations/solana/programIds';
import { phoenixEquityAt, readCompletedPhoenixPositions, readPhoenixDigest } from '../../../../workers/gateway/src/portfolioDigestPhoenix';
import type { DigestPrices } from '../../../../workers/gateway/src/portfolioDigestPrices';
import { assembleDigest } from '../../../../workers/gateway/src/portfolioDigestReport';
import { NATIVE_SOL_MINT, readDigestLedger, type DigestHoldings, type DigestLedgerEntry } from '../../../../workers/gateway/src/portfolioDigestSolana';

const USDC = 'USDC';
const endAtMs = 1_796_803_200_000;
const startAtMs = endAtMs - DIGEST_WINDOW_MS;
const token = (units: bigint): DigestHoldings => new Map([[USDC, { units: units * 1_000_000n, decimals: 6 }]]);
const marks = (price: string) => Array.from({ length: 169 }, (_, index) => ({ price, atMs: endAtMs - index * DIGEST_HOUR_MS }));
const prices: DigestPrices = new Map([[USDC, marks('1')], [NATIVE_SOL_MINT, marks('100')]]);

const entry = (kind: 'transfer' | 'phoenix', dollars: bigint): DigestLedgerEntry => ({
  kind, atMs: startAtMs, effects: token(dollars), external: token(dollars), fee: 0n, rent: 0n,
});

const entries: readonly DigestLedgerEntry[] = [
  entry('transfer', 50n), entry('transfer', -20n), entry('phoenix', -25n),
  { kind: 'transfer', atMs: startAtMs, external: new Map(), rent: 0n, fee: 10_000_000n,
    effects: new Map([[NATIVE_SOL_MINT, { units: -10_000_000n, decimals: 9 }]]) },
];
const input = {
  startAtMs, endAtMs, updatedAtMs: endAtMs + DIGEST_HOUR_MS, prices, collateralMint: USDC,
  ledger: {
    start: new Map([...token(100n), [NATIVE_SOL_MINT, { units: 1_000_000_000n, decimals: 9 }]]),
    end: new Map([...token(105n), [NATIVE_SOL_MINT, { units: 990_000_000n, decimals: 9 }]]),
    entries,
  },
  phoenix: [{ completed: { count: 2, netPnl: 9_000_000n },
    equity: { start: 0n, end: 34_000_000n, deposits: 25_000_000n, withdrawals: 0n } }],
};

it('matches internal collateral once, separates external flows and includes network fees', () => {
  expect(assembleDigest(input)).toMatchObject({
    coverage: 'complete', performanceUsdUnits: '8000000', moneyInUsdUnits: '50000000', moneyOutUsdUnits: '20000000',
    openingUsdUnits: '200000000', closingUsdUnits: '238000000',
    drivers: [
      { kind: 'phoenix', usdUnits: '9000000' },
      { kind: 'fees', usdUnits: '-1000000' },
    ],
  });
});

it('keeps the spot result when Phoenix collateral does not match the wallet movement', () => {
  const equity = input.phoenix[0]!.equity;
  expect(assembleDigest({ ...input, phoenix: [{ completed: { count: 2, netPnl: 9_000_000n },
    equity: { ...equity, deposits: 24_000_000n } }] }))
    .toMatchObject({ coverage: 'spot_only', performanceUsdUnits: '-1000000', completedPerps: { count: 2, netPnlUsdUnits: '9000000' } });
});

it('keeps the verified SOL result when unknown activity only charged a SOL fee', () => {
  expect(assembleDigest({
    ...input, ledger: { ...input.ledger, entries: entries.map((row, index) => index !== 3 ? row : {
      ...row, kind: 'unknown', effects: new Map([...row.effects, ['unrecognized', { units: 1n, decimals: 9 }]]),
    }) },
  })).toMatchObject({ coverage: 'partial_spot', performanceUsdUnits: '-1000000', usesCoinGeckoPrices: true });
});

it('retains a proven SOL transfer when a different asset in the same transaction is unresolved', () => {
  const sol = (units: bigint) => new Map([[NATIVE_SOL_MINT, { units, decimals: 9 }]]);
  const deposit = 500_000_000n;
  const fee = 5_000n;
  const tokenDelta = ['unrecognized', { units: 1n, decimals: 0 }] as const;
  const ledger = {
    start: sol(1_000_000_000n),
    end: new Map([...sol(1_000_000_000n + deposit - fee), tokenDelta]),
    entries: [{
      kind: 'unknown' as const, atMs: startAtMs, rent: 0n, fee,
      effects: new Map([...sol(deposit - fee), tokenDelta]),
      external: sol(deposit),
    }],
  };
  expect(assembleDigest({ ...input, ledger })).toMatchObject({
    coverage: 'partial_spot', performanceUsdUnits: '-500', moneyInUsdUnits: null,
    drivers: [{ kind: 'fees', asset: NATIVE_SOL_MINT, usdUnits: '-500' }],
  });
  const unresolvedSol = { ...ledger, entries: ledger.entries.map((row) => ({ ...row, external: sol(deposit - 1n) })) };
  expect(assembleDigest({ ...input, ledger: unresolvedSol }).performanceUsdUnits).toBeNull();
});

it('shows closed perps even when the wallet statement is unavailable', () => {
  expect(assembleDigest({ ...input, ledger: null })).toMatchObject({
    coverage: 'unavailable', usesCoinGeckoPrices: false, performanceUsdUnits: null,
    completedPerps: { count: 2, netPnlUsdUnits: '9000000' },
  });
});

it('counts each completed position once, independent of how many fills it contained', async () => {
  const position = {
    positionId: 'closed-long', status: 'closed', userPubkey: 'owner', traderPdaIndex: 0, entrySize: '0.0002',
    closedAt: new Date(startAtMs).toISOString(), closeKey: { slot: 100, slotIndex: 3, eventIndex: 1 },
    complete: true, netPnl: '0.25',
  };
  const page = jest.fn()
    .mockResolvedValueOnce({ data: [position, { ...position, positionId: 'open', status: 'open' }], hasMore: true, nextCursor: 'next' })
    .mockResolvedValueOnce({ data: [position, { ...position, positionId: 'another-close', netPnl: '-0.06' },
      { ...position, positionId: 'after-window', closedAt: new Date(endAtMs).toISOString() }], hasMore: false });
  await expect(readCompletedPhoenixPositions(page, 'owner', startAtMs, endAtMs)).resolves.toEqual({ count: 2, netPnl: 190_000n });
  expect(page).toHaveBeenCalledWith('/v1/users/owner/positions?traderPdaIndex=0&status=closed&limit=100&cursor=next');
});

it('recognizes a wrapped Phoenix deposit as venue collateral', async () => {
  const owner = 'wallet';
  const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const transactionToken = (amount: string) => ({
    accountIndex: 1, mint, owner, programId: tokenProgram, uiTokenAmount: { amount, decimals: 6 },
  });
  const mock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    const { method, params } = JSON.parse(String(options?.body)) as { method: string; params: [unknown, { programId?: string }] };
    const context = { slot: 30 };
    const rows = [{
      account: { owner: tokenProgram, data: { parsed: { info: {
        owner, mint, tokenAmount: { amount: '75000000', decimals: 6 },
      } } } },
    }];
    const result = method === 'getBalance' ? { context, value: 995_000 }
      : method === 'getBlockTime' ? endAtMs / 1000
        : method === 'getTokenAccountsByOwner' ? { context, value: params[1].programId === tokenProgram ? rows : [] }
          : { data: [{
              slot: 28, blockTime: startAtMs / 1000 + 10,
              transaction: {
                signatures: ['test-transaction'],
                message: {
                  accountKeys: [{ pubkey: owner }, { pubkey: 'token-account' }],
                  instructions: [{ programId: 'ember' }, { programId: 'phoenix' }],
                },
              },
              meta: { err: null, fee: 5000, preBalances: [1_000_000, 500], postBalances: [995_000, 500],
                preTokenBalances: [transactionToken('100000000')], postTokenBalances: [transactionToken('75000000')] },
            }] };
    return new Response(JSON.stringify({ result }), { headers: { 'content-type': 'application/json' } });
  });
  try {
    const ledger = await readDigestLedger({
      owners: [owner], provider: { id: 'helius', url: 'https://archive.test' },
      phoenixProgram: 'phoenix', emberProgram: 'ember', collateralMint: mint,
      startAtMs, endAtMs, signal: new AbortController().signal,
    });
    expect(ledger.start.get(mint)?.units).toBe(100_000_000n);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ kind: 'phoenix', fee: 5000n });
    expect(ledger.entries[0]?.external.get(mint)?.units).toBe(-25_000_000n);
  } finally {
    mock.mockRestore();
  }
});

it.each([false, true])('checks wallet access in an external transfer batch (%s)', async (touchesWallet) => {
  const owner = 'connected-wallet';
  const source = 'external-sender';
  const amount = 30_000_000;
  const context = { slot: 30 };
  const rpc = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    const { method } = JSON.parse(String(options?.body)) as { method: string };
    const result = method === 'getBalance' ? { context, value: amount }
      : method === 'getTokenAccountsByOwner' ? { context, value: [] }
        : method === 'getBlockTime' ? endAtMs / 1000
          : { data: [{
              slot: 28, blockTime: startAtMs / 1000 + 10,
              transaction: {
                signatures: ['batched-wallet-transfer'],
                message: {
                  accountKeys: [source, owner, 'other-account'].map((pubkey) => ({ pubkey })),
                  instructions: [
                    { programId: '11111111111111111111111111111111',
                      parsed: { type: 'transfer', info: { source, destination: owner, lamports: amount } } },
                    { programId: 'other-program', accounts: [touchesWallet ? owner : 'other-account'] },
                  ],
                },
              },
              meta: { err: null, fee: 5000, preBalances: [amount + 5000, 0, 1], postBalances: [0, amount, 1],
                preTokenBalances: [], postTokenBalances: [] },
            }] };
    return new Response(JSON.stringify({ result }), { headers: { 'content-type': 'application/json' } });
  });
  try {
    const ledger = await readDigestLedger({
      owners: [owner], provider: { id: 'helius', url: 'https://archive.test' },
      phoenixProgram: 'phoenix', emberProgram: 'ember', collateralMint: USDC,
      startAtMs, endAtMs, signal: new AbortController().signal,
    });
    expect(ledger.entries[0]?.kind).toBe(touchesWallet ? 'unknown' : 'transfer');
    expect(ledger.entries[0]?.external.get(NATIVE_SOL_MINT)?.units).toBe(touchesWallet ? undefined : BigInt(amount));
  } finally {
    rpc.mockRestore();
  }
});

it.each(['wallet', 'another-wallet'])('classifies a SOL swap with a temporary account closed to %s', async (destination) => {
  const owner = 'wallet';
  const wrapped = 'temporary-wsol';
  const systemProgram = '11111111111111111111111111111111';
  const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const tokenAmount = { amount: '50000000', decimals: 6 };
  const info = { mint, owner, tokenAmount };
  const parsed = (programId: string, type: string, fields: Record<string, unknown>) =>
    ({ programId, parsed: { type, info: fields } });
  const transaction = {
    slot: 28, blockTime: startAtMs / 1000 + 10,
    transaction: {
      signatures: ['wrapped-sol-swap'],
      message: {
        accountKeys: [owner, wrapped, 'usdc-account'].map((pubkey) => ({ pubkey })),
        instructions: [
          parsed(tokenProgram, 'initializeAccount3', { account: wrapped, mint: NATIVE_SOL_MINT, owner }),
          parsed(systemProgram, 'transfer', { source: owner, destination: wrapped, lamports: 500_000_000 }),
          parsed(tokenProgram, 'syncNative', { account: wrapped }),
          { programId: JUPITER_SWAP_PROGRAM_ID },
          parsed(tokenProgram, 'closeAccount', { account: wrapped, destination, owner }),
          { programId: LIGHTHOUSE_PROGRAM_ID, accounts: [owner], data: base58.encode(Uint8Array.of(6, 0, 0)) },
        ],
      },
    },
    meta: {
      err: null, fee: 5000, preBalances: [1_000_000_000, 0, 500], postBalances: [499_995_000, 0, 500],
      preTokenBalances: [],
      postTokenBalances: [{ accountIndex: 2, mint, owner, uiTokenAmount: tokenAmount, programId: tokenProgram }],
    },
  };
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    const { method, params } = JSON.parse(String(options?.body)) as { method: string; params: [unknown, { programId?: string }] };
    const context = { slot: 30 };
    const accounts = [{ account: { owner: tokenProgram, data: { parsed: { info } } } }];
    const result = method === 'getBalance' ? { context, value: 499_995_000 }
      : method === 'getBlockTime' ? endAtMs / 1000
        : method === 'getTokenAccountsByOwner' ? { context, value: params[1].programId === tokenProgram ? accounts : [] }
          : { data: [transaction] };
    return new Response(JSON.stringify({ result }), { headers: { 'content-type': 'application/json' } });
  });
  try {
    const ledger = await readDigestLedger({
      owners: [owner], provider: { id: 'helius', url: 'https://archive.test' },
      phoenixProgram: 'phoenix', emberProgram: 'ember', collateralMint: mint,
      startAtMs, endAtMs, signal: new AbortController().signal,
    });
    expect(ledger.entries[0]).toMatchObject({ kind: destination === owner ? 'swap' : 'unknown', fee: 5000n });
    expect(ledger.swapTimes).toEqual(destination === owner ? [transaction.blockTime * 1000] : []);
    expect(ledger.start.get(NATIVE_SOL_MINT)?.units).toBe(1_000_000_000n);
    expect(ledger.end.get(mint)?.units).toBe(50_000_000n);
    if (destination === owner) {
      const report = assembleDigest({
        ...input, ledger, collateralMint: mint,
        prices: new Map([[mint, marks('1')], [NATIVE_SOL_MINT, marks('100')]]),
      });
      expect(report.performanceUsdUnits).toBe('-500');
      expect(report.moneyOutUsdUnits).toBe('0');

      const swapAtMs = transaction.blockTime * 1000;
      const earlierCutoff = await readDigestLedger({
        owners: [owner], provider: { id: 'helius', url: 'https://archive.test' },
        phoenixProgram: 'phoenix', emberProgram: 'ember', collateralMint: mint,
        startAtMs, endAtMs: swapAtMs, signal: new AbortController().signal,
      });
      expect(earlierCutoff.swapTimes).toEqual([swapAtMs]);
      expect(earlierCutoff.entries).toEqual([]);
      expect(earlierCutoff.end.get(NATIVE_SOL_MINT)?.units).toBe(1_000_000_000n);
    }
  } finally {
    fetch.mockRestore();
  }
});

it('does not report full performance or cash flows when transfers cannot be priced', () => {
  expect(assembleDigest({ ...input, prices: new Map([[NATIVE_SOL_MINT, marks('100')]]) }))
    .toMatchObject({ coverage: 'partial_spot', performanceUsdUnits: '-1000000', moneyInUsdUnits: null, moneyOutUsdUnits: null });
});

it('uses only the Phoenix bucket ending one second before the wallet cutoff', () => {
  const cutoff = endAtMs / 1000;
  const valid = { timestamp: cutoff, startTime: cutoff - 3600, endTime: cutoff - 1, value: 34 };
  const later = { timestamp: cutoff + 3600, startTime: cutoff, endTime: cutoff + 3599, value: 100 };
  expect(phoenixEquityAt([valid, later], endAtMs)).toBe(34_000_000n);
  expect(phoenixEquityAt([later], endAtMs)).toBeNull();
});

it.each([true, false])('uses zero opening equity only when finalized trader activity starts inside the window (%s)', async (newTrader) => {
  const wallet = { owner: 'owner', trader: 'trader' };
  const cutoff = endAtMs / 1000;
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname;
    const body = path.startsWith('/v1/trader/state/') ? {
      authority: wallet.owner, traderPdaIndex: 0,
      snapshot: { subaccounts: [{ subaccountIndex: 0, escrowRequests: [], spotCollaterals: [] }] },
    } : path.startsWith('/v1/view/trader/') ? {
      traderKey: wallet.trader, authority: wallet.owner, traderPdaIndex: 0, traderSubaccountIndex: 0,
    } : path.endsWith('/portfolio-values') ? [
      { timestamp: cutoff, startTime: cutoff - 3600, endTime: cutoff - 1, value: 34 },
    ] : path.endsWith('/collateral-history') ? {
      data: [
        { eventType: 'deposit', amount: 451665, slot: 2, slotIndex: 0, eventIndex: 0,
          timestamp: startAtMs / 1000 + 3600, traderPdaIndex: 0, traderSubaccountIndex: 0 },
        { eventType: 'withdrawal', amount: '-150000', slot: 3, slotIndex: 0, eventIndex: 0,
          timestamp: startAtMs / 1000 + 7200, traderPdaIndex: 0, traderSubaccountIndex: 0 },
      ],
      hasMore: false,
    } : path.endsWith('/positions') ? {
      data: [{
        userPubkey: wallet.owner, traderPdaIndex: 0, positionId: 'recent-close',
        status: 'closed', closedAt: new Date(endAtMs + 1_000).toISOString(),
        closeKey: { slot: 10, slotIndex: 0, eventIndex: 0 }, entrySize: '0.01', complete: true, netPnl: '0.25',
      }],
      hasMore: false,
    } : { data: [], hasMore: false };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  });
  try {
    const report = await readPhoenixDigest({
      origin: 'https://phoenix.test', wallet, startAtMs, endAtMs, activityEndAtMs: endAtMs + 2_000,
      signal: new AbortController().signal,
      readFirstActivity: async () => newTrader ? startAtMs + DIGEST_HOUR_MS : startAtMs - DIGEST_HOUR_MS,
    });
    expect(report.equity).toEqual(newTrader
      ? { start: 0n, end: 34_000_000n, deposits: 451_665n, withdrawals: 150_000n } : null);
    expect(report.completed).toEqual({ count: 1, netPnl: 250_000n });
  } finally {
    fetch.mockRestore();
  }
});
