import { GatewayError, postSignedGatewayRequest } from '@/integrations/api/gatewayClient';
import { arenaIssueToast, arenaToast, requestArena } from '@/integrations/perps-arena/client';
import { ARENA_OPERATION } from '@/integrations/perps-arena/protocol';

jest.mock('expo-crypto', () => ({ randomUUID: () => 'de1e043d-e18e-4ee5-962f-53a0100ccc81' }));
jest.mock('@/config/appConfig', () => ({
  readAppConfig: () => ({ ok: true, value: { cluster: 'mainnet', api: { origin: 'https://arena.invalid' } } }),
}));
jest.mock('@/integrations/api/gatewayClient', () => ({
  ...jest.requireActual('@/integrations/api/gatewayClient'),
  postSignedGatewayRequest: jest.fn(),
}));

const post = jest.mocked(postSignedGatewayRequest);
const signer = { publicKey: new Uint8Array(32), sign: jest.fn() };
const lobby = { network: 'devnet', now: 100, seat: null, waiting: { '1': 0, '2': 3, '5': 1, '10': 0 } };

describe('Perps Arena gateway client', () => {
  it('distinguishes pending receipts from a general connection delay without exposing RPC details', () => {
    const issue = arenaIssueToast('Connection delayed (Helius getTransaction -32015). Retrying.');
    expect(issue).toEqual({ message: 'Checking settlement receipt…', outcome: 'info' });
    expect(issue.message.length).toBeLessThanOrEqual(30);
    expect(arenaIssueToast('Connection delayed (PER getAccountInfo). Retrying.').message)
      .toBe('Connection delayed. Retrying.');
  });

  it('authenticates a lobby read without an intent to join', async () => {
    post.mockResolvedValueOnce(lobby);
    const { signal } = new AbortController();
    await expect(requestArena(signer, { action: 'status' }, signal)).resolves.toEqual(lobby);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      operation: ARENA_OPERATION, signer, body: { action: 'status' }, signal,
    }));
    expect(post.mock.calls[0]?.[0].idempotencyKey).toBeUndefined();
  });

  it('reuses a single key when a create response times out', async () => {
    post.mockRejectedValueOnce(new GatewayError('Timeout', 0, 'request_timeout')).mockResolvedValueOnce(lobby);
    await requestArena(signer, { action: 'create', stake: '2.5' }, new AbortController().signal, 'devnet');
    expect(post.mock.calls[0]?.[0].body).toMatchObject({ network: 'devnet' });
    expect(post).toHaveBeenCalledTimes(2);
    const key = post.mock.calls[0]?.[0].idempotencyKey;
    expect(key).toBeDefined();
    expect(post.mock.calls[1]?.[0].idempotencyKey).toBe(key);
  });

  it('blocks actions without discovery and rejects a response from a different profile', async () => {
    const { signal } = new AbortController();
    await expect(requestArena(signer, { action: 'queue', stakes: ['1'] }, signal))
      .rejects.toMatchObject({ code: 'arena_network_changed' });
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValueOnce({ ...lobby, network: 'mainnet' });
    await expect(requestArena(signer, { action: 'status' }, signal, 'devnet'))
      .rejects.toMatchObject({ code: 'arena_network_changed' });
  });

  it('never retries a cancelled join', async () => {
    const controller = new AbortController();
    post.mockImplementationOnce(async () => {
      controller.abort();
      throw new GatewayError('Cancelled', 0, 'request_cancelled');
    });
    await expect(requestArena(signer, { action: 'join', code: 'ABCDEFGH' }, controller.signal, 'devnet'))
      .rejects.toMatchObject({ code: 'request_cancelled' });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('rejects an expired seat or incomplete counts and redacts upstream errors', async () => {
    const seat = { phase: 'searching', id: 'de1e043d-e18e-4ee5-962f-53a0100ccc81', stakes: ['2'], expiresAt: 99 };
    for (const data of [{ ...lobby, seat }, { ...lobby, waiting: { '1': 0 } }]) {
      post.mockResolvedValueOnce(data);
      await expect(requestArena(signer, { action: 'status' }, new AbortController().signal))
        .rejects.toMatchObject({ code: 'arena_invalid_response' });
    }
    expect(arenaToast(new GatewayError('upstream detail', 503, 'arena_unavailable')))
      .toBe('Matchmaking is unavailable.');
  });
});
