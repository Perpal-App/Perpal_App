import { base58, base64 } from '@scure/base';
import { ReadableStream } from 'node:stream/web';

import {
  ProviderRouter,
  type ProviderEndpoint,
  type RouterOptions,
} from '../../../workers/gateway/src/providerRouter';
import { dispatchRpc } from '../../../workers/gateway/src/rpcDispatch';

const ENDPOINTS: readonly ProviderEndpoint[] = [
  { id: 'helius', url: 'https://helius.example' },
  { id: 'alchemy', url: 'https://alchemy.example' },
];

const OPTIONS: RouterOptions = {
  failureThreshold: 2,
  openDurationMs: 1_000,
  hedgeAfterMs: 100,
  timeoutMs: 1_000,
};

const signatureBytes = new Uint8Array(64).fill(7);
const signature = base58.encode(signatureBytes);
const writeBody = JSON.stringify({
  jsonrpc: '2.0', id: 1, method: 'sendTransaction',
  params: [base64.encode(Uint8Array.of(1, ...signatureBytes, 0)), { encoding: 'base64' }],
});
const accepted = JSON.stringify({ jsonrpc: '2.0', id: 1, result: signature });
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('dispatchRpc', () => {
  it('broadcasts identical write bytes to every healthy provider', async () => {
    const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>(
      async () => new Response(accepted),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await dispatchRpc(
      new ProviderRouter(ENDPOINTS, OPTIONS),
      writeBody,
      'write',
    );

    expect(result.routing).toBe('broadcast');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map((call) => call[1]?.body)).toEqual([
      writeBody,
      writeBody,
    ]);
  });

  it('returns the first accepted signature while the other provider is still responding', async () => {
    let finishSecond: ((response: Response) => void) | undefined;
    const second = new Promise<Response>((resolve) => {
      finishSecond = resolve;
    });
    const fetchMock = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(new Response(accepted))
      .mockReturnValueOnce(second);
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      const result = await dispatchRpc(
        new ProviderRouter(ENDPOINTS, OPTIONS),
        writeBody,
        'write',
      );
      expect(result.provider.id).toBe('helius');
      expect(result.routing).toBe('broadcast');
      await expect(result.response.text()).resolves.toBe(accepted);
    } finally {
      finishSecond?.(new Response(accepted));
      await second;
    }
  });

  it('fails an idempotent heavy read over to the other provider', async () => {
    const fetchMock = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockRejectedValueOnce(new Error('primary unavailable'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: [] })));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await dispatchRpc(
      new ProviderRouter(ENDPOINTS, OPTIONS),
      '{"jsonrpc":"2.0","id":1,"method":"getProgramAccounts"}',
      'heavy-read',
    );

    expect(result.routing).toBe('failover');
    expect(result.provider.id).toBe('alchemy');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the second provider when the first replies with a temporary RPC error', async () => {
    const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32005 } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 100 })));
    globalThis.fetch = fetchMock as typeof fetch;
    const result = await dispatchRpc(new ProviderRouter(ENDPOINTS, OPTIONS),
      '{"jsonrpc":"2.0","id":1,"method":"getSlot"}', 'read');
    expect(result.provider.id).toBe('alchemy');
    await expect(result.response.json()).resolves.toMatchObject({ result: 100 });
  });

  it('keeps searching when a provider acknowledges a different signature', async () => {
    const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'different' })))
      .mockResolvedValueOnce(new Response(accepted));
    globalThis.fetch = fetchMock as typeof fetch;
    await expect(dispatchRpc(new ProviderRouter(ENDPOINTS, OPTIONS), writeBody, 'write')).resolves.toMatchObject({
      provider: { id: 'alchemy' }, writeOutcome: 'accepted',
    });
  });

  it('cancels a response body that stalls after successful headers', async () => {
    const cancel = jest.fn();
    const response = new Response(null);
    const body = new ReadableStream<Uint8Array>({ cancel });
    Object.defineProperty(response, 'body', { value: body });
    const fetchMock = jest.fn(async () => response);
    globalThis.fetch = fetchMock as typeof fetch;
    const router = new ProviderRouter(ENDPOINTS.slice(0, 1), { ...OPTIONS, timeoutMs: 25 });
    await expect(dispatchRpc(router, '{"jsonrpc":"2.0","id":1,"method":"getSlot"}', 'read')).rejects.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(body.locked).toBe(false);
    expect(router.snapshot()[0]?.inFlight).toBe(0);
  });

  it('fans out a rejected batch and restores request order', async () => {
    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'getSlot' },
      { jsonrpc: '2.0', id: 2, method: 'getSlot' },
    ] as const;
    const fetchMock = jest
      .fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 100 })),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: 200 })),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await dispatchRpc(
      new ProviderRouter(ENDPOINTS, OPTIONS),
      JSON.stringify(requests),
      'read',
      requests,
    );

    await expect(result.response.json()).resolves.toEqual([
      { jsonrpc: '2.0', id: 1, result: 100 },
      { jsonrpc: '2.0', id: 2, result: 200 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('preserves mixed read and simulation envelopes in the original request order', async () => {
    const requests = [
      { jsonrpc: '2.0', id: 'fee', method: 'getFeeForMessage' },
      { jsonrpc: '2.0', id: 'sim', method: 'simulateTransaction' },
      { jsonrpc: '2.0', id: 'rent', method: 'getMinimumBalanceForRentExemption' },
    ] as const;
    const [fee, simulation, rent] = [
      { jsonrpc: '2.0', id: 'fee', result: { value: 5_000 } },
      { jsonrpc: '2.0', id: 'sim', error: { code: -32602, message: 'Provider rejected simulation' } },
      { jsonrpc: '2.0', id: 'rent', result: 890_880 },
    ];
    const fetchMock = jest.fn(async (_url, options) => new Response(JSON.stringify(
      String(options?.body).startsWith('[') ? [rent, fee] : simulation,
    )));
    globalThis.fetch = fetchMock as typeof fetch;
    const router = new ProviderRouter([{ ...ENDPOINTS[0]! }], OPTIONS);
    const result = await dispatchRpc(router, JSON.stringify(requests), 'heavy-read', requests);
    await expect(result.response.json()).resolves.toEqual([fee, simulation, rent]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('hedges an unsigned replace-blockhash simulation when the first provider stalls', async () => {
    const request = { jsonrpc: '2.0', id: 1, method: 'simulateTransaction',
      params: ['preview', { sigVerify: false, replaceRecentBlockhash: true }] } as const;
    const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: { err: null } } })));
    globalThis.fetch = fetchMock as typeof fetch;
    const router = new ProviderRouter(ENDPOINTS, { ...OPTIONS, hedgeAfterMs: 5 });
    const result = await dispatchRpc(router, JSON.stringify(request), 'heavy-read');
    expect(result.routing).toBe('hedged');
    expect(result.provider.id).toBe('alchemy');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
