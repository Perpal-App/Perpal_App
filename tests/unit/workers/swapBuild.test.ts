import { handleSwapBuildRequest } from '../../../workers/gateway/src/swapBuildHandler';

const sol = 'So11111111111111111111111111111111111111112';
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const taker = '11111111111111111111111111111111';
const programId = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const config = {
  apiKey: 'fixture-key',
  origin: 'https://jupiter-build.example',
  legacyStablecoinMints: { USDC: usdc, USDT: '' },
  swapAssetMints: { SOL: sol, USDC: usdc },
};
const payload = { amount: '20000000', inputMint: sol, outputMint: usdc, taker };
const build = {
  inputMint: sol, outputMint: usdc, inAmount: payload.amount, outAmount: '1191810',
  otherAmountThreshold: '1185851', swapMode: 'ExactIn', slippageBps: 50,
  blockhashWithMetadata: {}, computeBudgetInstructions: [], setupInstructions: [], otherInstructions: [],
  swapInstruction: {
    programId,
    accounts: [
      { pubkey: taker, isSigner: true, isWritable: false },
      { pubkey: taker, isSigner: false, isWritable: false },
    ],
  },
};
const writableAliasBuild = {
  ...build,
  swapInstruction: {
    ...build.swapInstruction,
    accounts: [
      build.swapInstruction.accounts[0],
      { pubkey: taker, isSigner: false, isWritable: true },
    ],
  },
};

it('asks Jupiter for a smaller route when an extra account grants the wallet write access', async () => {
  const limits: string[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const query = new URL(String(url)).searchParams;
    const limit = query.get('maxAccounts');
    expect(query.get('maxBytes')).toBe('1200');
    expect(query.get('amount')).toBe(payload.amount);
    expect(query.get('slippageBps')).toBe('50');
    limits.push(limit ?? '');
    return Response.json(limit === '64' ? writableAliasBuild : build);
  });

  const { response } = await handleSwapBuildRequest({ config, payload, traceId: 'test' });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(build);
  expect(limits).toEqual(['64', '32']);
});

it('never returns an incompatible route even if all smaller routes have the same issue', async () => {
  const fetchBuild = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(writableAliasBuild));

  const { response } = await handleSwapBuildRequest({ config, payload, traceId: 'test' });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: 'swap_route_unavailable' } });
  expect(fetchBuild).toHaveBeenCalledTimes(3);
});

it('stops rerouting when the user changes the pair while Jupiter is responding', async () => {
  const controller = new AbortController();
  const fetchBuild = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    controller.abort();
    return Response.json(writableAliasBuild);
  });

  const { response } = await handleSwapBuildRequest({
    config, payload, signal: controller.signal, traceId: 'test',
  });
  expect(response.status).toBe(499);
  expect(fetchBuild).toHaveBeenCalledTimes(1);
});
