/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import {
  assertPhoenixOpeningDestination,
  phoenixOpeningBlock,
  selectPhoenixIsolatedAccount,
} from '@/integrations/perps/phoenix/phoenixIsolatedMargin';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';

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

it('allows a separate market but refuses both a repeat position and a working order', () => {
  const state = { positions: [{ symbol: 'SOL' }], orders: [{ symbol: 'ETH' }] } as unknown as PhoenixPortfolioSnapshot;
  expect(phoenixOpeningBlock(state, 'SOL')).toBe('Position already open');
  expect(phoenixOpeningBlock(state, 'ETH')).toBe('Order already open');
  expect(phoenixOpeningBlock(state, 'BTC')).toBeNull();
  expect(() => assertPhoenixOpeningDestination({ ...portfolio(), positions: state.positions }, 'SOL', reviewed))
    .toThrow('Position already open');
});

it('skips occupied slots and refuses a reviewed slot that gained exposure', () => {
  const state = portfolio();
  expect(selectPhoenixIsolatedAccount(state).subaccountIndex).toBe(2);
  expect(() => assertPhoenixOpeningDestination(state, 'BTC', reviewed)).not.toThrow();
  const changed = {
    ...state,
    riskContext: { ...state.riskContext!, isolatedAccounts: [slot(1), slot(2, ['BTC'])] },
  };
  expect(() => assertPhoenixOpeningDestination(changed, 'BTC', reviewed)).toThrow('Trading account changed');
});
