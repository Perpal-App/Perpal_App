/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import {
  assertPhoenixOpeningDestination,
  selectPhoenixIsolatedAccount,
} from '@/integrations/perps/phoenix/phoenixIsolatedMargin';
import {
  assertPhoenixEntryPosition, phoenixEntryMarginMode, phoenixEntryPosition, projectPhoenixPositionChange,
} from '@/integrations/perps/phoenix/phoenixPositionEntry';
import type { PhoenixPortfolioSnapshot, PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';

jest.mock('@ellipsis-labs/rise', () => ({ MAX_SUBACCOUNTS: 100 }));
jest.mock('@/integrations/perps/phoenix/phoenixTransactions', () => ({}));

function slot(subaccountIndex: number, activeSymbols: readonly string[] = []) {
  return {
    subaccount: { subaccountIndex, collateralBalanceQuoteLots: '0', markets: [] },
    activeSymbols,
    initialMarginBaseUnits: 0n,
    reusable: true,
  };
}

function portfolio() {
  return {
    initialized: true, positions: [], orders: [],
    riskContext: {
      isolatedAccounts: [slot(1, ['SOL']), slot(2)], markets: new Map(), makerFeeMultiplier: 1, takerFeeMultiplier: 1,
    },
  } as unknown as PhoenixPortfolioSnapshot;
}

const reviewed = { subaccountIndex: 2, needsRegistration: false, transferBaseUnits: 550_000n, rentLamports: 0n };

const btc: PhoenixPosition = {
  symbol: 'BTC', amount: '0.02', entryPrice: '50000', side: 'long', margin: '20', funding: '0',
  marginMode: 'cross', subaccountIndex: 0, positionSequenceNumber: '2', liquidationPrice: null,
  unrealizedPnl: null, openedAtMs: null,
};

it('allows SOL on the same account while BTC is open', () => {
  const state = { ...portfolio(), positions: [btc] };
  expect(phoenixEntryPosition(state, 'BTC')).toBe(btc);
  expect(phoenixEntryMarginMode(false, phoenixEntryPosition(state, 'SOL'))).toBe('cross');
  expect(phoenixEntryMarginMode(true)).toBe('isolated');
  expect(() => assertPhoenixEntryPosition(state, 'SOL', null, 0)).not.toThrow();
  expect(() => assertPhoenixEntryPosition(state, 'BTC', null, 0)).toThrow('Position changed');
});

it('reviews the resulting BTC position and rejects stale or duplicate exposure', () => {
  const state = { ...portfolio(), positions: [btc] };
  const change = projectPhoenixPositionChange(btc, 'long', 100_000_000n, 56_000n * 10n ** 10n);
  expect(change).toMatchObject({ kind: 'increase', projectedAmount: '0.03', projectedEntryPrice: '52000' });
  expect(() => assertPhoenixEntryPosition(state, 'BTC', change, 0)).not.toThrow();
  expect(() => assertPhoenixEntryPosition({ ...state, positions: [{ ...btc, amount: '0.03' }] }, 'BTC', change, 0))
    .toThrow('Position changed');
  expect(() => phoenixEntryPosition({ ...state, positions: [btc, { ...btc, subaccountIndex: 2 }] }, 'BTC'))
    .toThrow('Close duplicate positions');
});

it('distinguishes reductions, full closes, and reversals before signing', () => {
  const price = 56_000n * 10n ** 10n;
  expect(projectPhoenixPositionChange(btc, 'short', 100_000_000n, price))
    .toMatchObject({ kind: 'reduce', projectedAmount: '0.01', projectedEntryPrice: '50000' });
  expect(projectPhoenixPositionChange(btc, 'short', 200_000_000n, price))
    .toMatchObject({ kind: 'close', projectedAmount: '0', projectedEntryPrice: null });
  expect(projectPhoenixPositionChange(btc, 'short', 300_000_000n, price))
    .toMatchObject({ kind: 'reverse', projectedAmount: '0.01', projectedEntryPrice: '56000' });
});

it('skips occupied slots and refuses a reviewed slot that gained exposure', () => {
  const state = portfolio();
  expect(selectPhoenixIsolatedAccount(state).subaccountIndex).toBe(2);
  expect(() => assertPhoenixOpeningDestination(state, reviewed)).not.toThrow();
  const changed = {
    ...state,
    riskContext: { ...state.riskContext!, isolatedAccounts: [slot(1), slot(2, ['BTC'])] },
  };
  expect(() => assertPhoenixOpeningDestination(changed, reviewed)).toThrow('Trading account changed');
});
