import { handleSwapQuoteRequest, parseSwapOrderQuote } from '../../../workers/gateway/src/swapExitQuoteHandler';

const requestTime = Date.UTC(2026, 11, 5);
const route = {
  inputMint: 'sol',
  outputMint: 'usdc',
  inAmount: '100000000',
  outAmount: '8000000',
  swapMode: 'ExactIn',
  routePlan: [{}],
};
const request = { from: 'SOL', inputMint: 'sol', outputMint: 'usdc', inputBaseUnits: route.inAmount } as const;

it('returns a no-route result for an amount Jupiter cannot swap', async () => {
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ error: 'No routes found' }, { status: 400 }));
  const result = await handleSwapQuoteRequest({
    config: {
      apiKey: 'fixture-key',
      origin: 'https://jupiter-no-route.example',
      legacyStablecoinMints: { USDC: 'usdc', USDT: 'usdt' },
      swapAssetMints: { SOL: 'sol', USDC: 'usdc' },
    },
    exitEstimate: false, payload: { from: 'SOL', inputBaseUnits: '1' }, traceId: 'test',
  });

  expect(result.response.status).toBe(400);
  expect(await result.response.json()).toMatchObject({ error: { code: 'swap_route_unavailable' } });
});

it('returns no route when Jupiter echoes the request with zero output', async () => {
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ ...route, inAmount: '1', outAmount: '0', routePlan: [] }));
  const result = await handleSwapQuoteRequest({
    config: {
      apiKey: 'fixture-key',
      origin: 'https://jupiter-zero-output.example',
      legacyStablecoinMints: { USDC: 'usdc', USDT: 'usdt' },
      swapAssetMints: { SOL: 'sol', USDC: 'usdc' },
    },
    exitEstimate: false, payload: { from: 'SOL', inputBaseUnits: '1' }, traceId: 'test',
  });

  expect(result.response.status).toBe(400);
  expect(await result.response.json()).toMatchObject({ error: { code: 'swap_route_unavailable' } });
});

it('keeps an upstream quote rejection distinct from an outage', async () => {
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ error: 'Provider rejected the request' }, { status: 400 }));
  const result = await handleSwapQuoteRequest({
    config: {
      apiKey: 'fixture-key',
      origin: 'https://jupiter-rejected-quote.example',
      legacyStablecoinMints: { USDC: 'usdc', USDT: 'usdt' },
      swapAssetMints: { SOL: 'sol', USDC: 'usdc' },
    },
    exitEstimate: false, payload: { from: 'SOL', inputBaseUnits: '1' }, traceId: 'test',
  });

  expect(result.response.status).toBe(400);
  expect(await result.response.json()).toMatchObject({ error: { code: 'swap_quote_rejected' } });
});

it('translates a cached wallet quote separately for phones with different clocks', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(requestTime);
  const fetchQuote = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const query = new URL(String(url)).searchParams;
    return Response.json({ ...route, inputMint: query.get('inputMint'), outputMint: query.get('outputMint') });
  });
  const quote = {
    config: {
      apiKey: 'fixture-key',
      origin: 'https://jupiter-clock.example',
      legacyStablecoinMints: { USDC: 'usdc', USDT: 'usdt' },
      swapAssetMints: { SOL: 'sol', USDC: 'usdc' },
    },
    exitEstimate: false,
    payload: {
      inputMint: 'So11111111111111111111111111111111111111112',
      outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      inputBaseUnits: route.inAmount,
    },
    traceId: 'test',
  };
  const slowPhone = await handleSwapQuoteRequest({ ...quote, quoteClockOffsetMs: -10_000 });
  expect(await slowPhone.response.json()).toMatchObject({ expiresAtMs: requestTime + 5_000 });

  now.mockReturnValue(requestTime + 500);
  const fastPhone = await handleSwapQuoteRequest({ ...quote, quoteClockOffsetMs: 20_000 });
  expect(await fastPhone.response.json()).toMatchObject({ expiresAtMs: requestTime + 35_000 });
  expect(fetchQuote).toHaveBeenCalledTimes(1);
});

describe('Jupiter swap exit estimate', () => {
  it('quotes the reviewed SOL input and uses the earlier expiry', () => {
    const expiresAtMs = requestTime + 9_000;
    expect(parseSwapOrderQuote({ ...route, expireAt: new Date(expiresAtMs).toISOString() }, request, requestTime))
      .toEqual({ from: 'SOL', inputBaseUnits: '100000000', outputBaseUnits: '8000000', expiresAtMs });
    expect(parseSwapOrderQuote(route, request, requestTime)?.expiresAtMs)
      .toBe(requestTime + 15_000);
  });

  it('rejects unrouteable, mismatched, and expired estimates', () => {
    for (const patch of [
      { routePlan: [] }, { outputMint: 'different' }, { inAmount: '90000000' },
      { outAmount: '0' }, { outAmount: '18446744073709551616' }, { expireAt: new Date(requestTime).toISOString() },
    ]) {
      expect(parseSwapOrderQuote({ ...route, ...patch }, request, requestTime)).toBeNull();
    }
  });
});

it('quotes both wallet swap directions without a taker and preserves the exit response', async () => {
  const config = {
    apiKey: 'fixture-key',
    origin: 'https://jupiter.example',
    legacyStablecoinMints: { USDC: 'usdc', USDT: 'usdt' },
    swapAssetMints: { SOL: 'sol', USDC: 'usdc' },
  };
  const fetchQuote = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const requestUrl = new URL(String(url));
    expect(requestUrl.searchParams.has('taker')).toBe(false);
    expect(requestUrl.searchParams.has('payer')).toBe(false);
    expect(requestUrl.searchParams.get('excludeRouters')).toBe('jupiterz,dflow,okx');
    return new Response(JSON.stringify({
      ...route,
      inputMint: requestUrl.searchParams.get('inputMint'),
      outputMint: requestUrl.searchParams.get('outputMint'),
      inAmount: requestUrl.searchParams.get('amount'),
    }), { headers: { 'content-type': 'application/json' } });
  });
  try {
    for (const from of ['USDC', 'SOL'] as const) {
      const { response } = await handleSwapQuoteRequest({
        config, exitEstimate: false, payload: { from, inputBaseUnits: '10' }, traceId: 'test',
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ from, inputBaseUnits: '10', outputBaseUnits: route.outAmount });
    }
    const { response } = await handleSwapQuoteRequest({
      config, exitEstimate: true, payload: { inputLamports: '10' }, traceId: 'test',
    });
    expect(await response.json()).toMatchObject({ inputLamports: '10', outputUsdcBaseUnits: route.outAmount });

    const pair = {
      inputMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      inputBaseUnits: '10',
    };
    const pairResponse = await handleSwapQuoteRequest({ config, exitEstimate: false, payload: pair, traceId: 'test' });
    expect(pairResponse.response.status).toBe(200);
    expect(await pairResponse.response.json()).toMatchObject({ ...pair, outputBaseUnits: route.outAmount });
  } finally {
    fetchQuote.mockRestore();
  }
});

it('reuses only a very recent Jupiter quote for the exact pair and amount', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(requestTime);
  const fetchQuote = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const query = new URL(String(url)).searchParams;
    return new Response(JSON.stringify({
      ...route, inputMint: query.get('inputMint'), outputMint: query.get('outputMint'), inAmount: query.get('amount'),
    }), { headers: { 'content-type': 'application/json' } });
  });
  try {
    const config = {
      apiKey: 'fixture-key', origin: 'https://jupiter-cache.example',
      legacyStablecoinMints: { USDC: 'usdc', USDT: 'usdt' }, swapAssetMints: { SOL: 'sol', USDC: 'usdc' },
    };
    const quote = async (from: 'SOL' | 'USDC', inputBaseUnits: string) => {
      const result = await handleSwapQuoteRequest({
        config, exitEstimate: false, payload: { from, inputBaseUnits }, traceId: 'test',
      });
      expect(result.response.status).toBe(200);
      return result.response.json();
    };
    const initial = await quote('SOL', '10');
    now.mockReturnValue(requestTime + 500);
    expect(await quote('SOL', '10')).toEqual(initial);
    expect(fetchQuote).toHaveBeenCalledTimes(1);
    expect(await quote('SOL', '11')).toMatchObject({ inputBaseUnits: '11' });
    expect(await quote('USDC', '10')).toMatchObject({ from: 'USDC' });
    expect(fetchQuote).toHaveBeenCalledTimes(3);
    now.mockReturnValue(requestTime + 2_999);
    expect(await quote('SOL', '10')).toEqual(initial);
    expect(fetchQuote).toHaveBeenCalledTimes(3);
    now.mockReturnValue(requestTime + 3_000);
    expect(await quote('SOL', '10')).toMatchObject({ expiresAtMs: requestTime + 18_000 });
    expect(fetchQuote).toHaveBeenCalledTimes(4);
  } finally {
    now.mockRestore();
    fetchQuote.mockRestore();
  }
});
