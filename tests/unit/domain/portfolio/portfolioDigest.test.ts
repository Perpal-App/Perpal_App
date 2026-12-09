import { DIGEST_HOUR_MS, DIGEST_WINDOW_MS } from '@/integrations/solana/portfolioDigestProtocol';
import { phoenixEquityAt } from '../../../../workers/gateway/src/portfolioDigestPhoenix';
import type { DigestPrices } from '../../../../workers/gateway/src/portfolioDigestPrices';
import { assembleDigest } from '../../../../workers/gateway/src/portfolioDigestReport';
import { NATIVE_SOL_MINT, type DigestHoldings, type DigestLedgerEntry } from '../../../../workers/gateway/src/portfolioDigestSolana';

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
  phoenix: [{ fills: 2, equity: { start: 0n, end: 34_000_000n, deposits: 25_000_000n, withdrawals: 0n } }],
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
  expect(assembleDigest({ ...input, phoenix: [{ fills: 2, equity: { ...equity, deposits: 24_000_000n } }] }))
    .toMatchObject({ coverage: 'spot_only', performanceUsdUnits: '-1000000', phoenixFills: 2 });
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
