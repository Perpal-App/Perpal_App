import { totalFunds } from '@/domain/portfolio/accountFigures';

const main = { valuation: { usdBaseUnits: 1_640_000n, unpricedAssetCount: 0 } };
const previous = { valuation: { usdBaseUnits: 400_000n, unpricedAssetCount: 0 } };
const mainEquity = { accountEquity: '0' };
const previousEquity = { accountEquity: '0.75' };

describe('totalFunds', () => {
  it('shows the connected wallet total once Phoenix confirms there is no equity', () => {
    expect(totalFunds({ mainWallet: main, tradingWallet: null }, mainEquity, undefined)?.baseUnits)
      .toBe(1_640_000n);
  });

  it('includes Phoenix equity for a connected wallet', () => {
    expect(totalFunds({ mainWallet: main, tradingWallet: null }, { accountEquity: '0.12' }, undefined)?.baseUnits)
      .toBe(1_760_000n);
  });

  it('waits for Phoenix equity when the current account has not been read', () => {
    expect(totalFunds({ mainWallet: main, tradingWallet: null }, null, undefined)).toBeNull();
  });

  it('adds a previous wallet and its equity once both are loaded', () => {
    const balances = { mainWallet: main, tradingWallet: previous };
    expect(totalFunds(balances, mainEquity, null)).toBeNull();
    expect(totalFunds({ ...balances, tradingWallet: null }, mainEquity, previousEquity)).toBeNull();
    expect(totalFunds(balances, mainEquity, previousEquity)?.baseUnits).toBe(2_790_000n);
  });
});
