import { parseSwapExitQuote } from '../../../workers/gateway/src/swapExitQuoteHandler';

const requestTime = Date.UTC(2026, 11, 5);
const route = {
  inputMint: 'sol',
  outputMint: 'usdc',
  inAmount: '100000000',
  outAmount: '8000000',
  swapMode: 'ExactIn',
  routePlan: [{}],
};

describe('Jupiter swap exit estimate', () => {
  it('quotes the reviewed SOL input and uses the earlier expiry', () => {
    const expiresAtMs = requestTime + 9_000;
    expect(parseSwapExitQuote({ ...route, expireAt: new Date(expiresAtMs).toISOString() }, 'sol', 'usdc', route.inAmount, requestTime))
      .toEqual({ inputLamports: '100000000', outputUsdcBaseUnits: '8000000', expiresAtMs });
    expect(parseSwapExitQuote(route, 'sol', 'usdc', route.inAmount, requestTime)?.expiresAtMs)
      .toBe(requestTime + 15_000);
  });

  it('rejects unrouteable, mismatched, and expired estimates', () => {
    for (const patch of [
      { routePlan: [] }, { outputMint: 'different' }, { inAmount: '90000000' },
      { outAmount: '0' }, { outAmount: '18446744073709551616' }, { expireAt: new Date(requestTime).toISOString() },
    ]) {
      expect(parseSwapExitQuote({ ...route, ...patch }, 'sol', 'usdc', route.inAmount, requestTime)).toBeNull();
    }
  });
});
