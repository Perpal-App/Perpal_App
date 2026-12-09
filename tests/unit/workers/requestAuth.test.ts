import { createHash, generateKeyPairSync, sign } from 'node:crypto';

import {
  buildGatewaySigningMessage,
  GATEWAY_RPC_BATCH_OPERATION,
  gatewayHeaders,
} from '../../../src/integrations/api/gatewayProtocol';
import { authenticateRequest } from '../../../workers/gateway/src/requestAuth';

type AuthInput = Parameters<typeof authenticateRequest>[0];

function walletBalanceRequest(allowed = true) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const body = JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'getBalance' }]);
  const nowMs = Date.now();
  const timestamp = String(nowMs);
  const nonce = 'test_balance_nonce';
  const operation = GATEWAY_RPC_BATCH_OPERATION;
  const signature = sign(null, buildGatewaySigningMessage({
    bodyHash: createHash('sha256').update(body).digest('hex'),
    idempotencyKey: '',
    network: 'mainnet',
    nonce,
    operation,
    timestamp,
  }), privateKey);
  const request = new Request('https://gateway.example/v1/rpc', {
    method: 'POST', body,
    headers: {
      [gatewayHeaders.network]: 'mainnet',
      [gatewayHeaders.nonce]: nonce,
      [gatewayHeaders.publicKey]: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex'),
      [gatewayHeaders.signature]: signature.toString('hex'),
      [gatewayHeaders.timestamp]: timestamp,
    },
  });
  const reserve = jest.fn<Promise<boolean>, []>().mockResolvedValueOnce(true).mockResolvedValue(false);
  const getByName = jest.fn(() => ({ reserve }));
  const security: AuthInput['security'] = {
    state: { getByName } as unknown as AuthInput['security']['state'],
    rateLimiter: { limit: async () => ({ success: allowed }) },
    globalRateLimiter: { limit: async () => ({ success: true }) },
  };
  const input: AuthInput = { body, request, cluster: 'mainnet', nowMs, operation, security };
  return { input, getByName, reserve };
}

it('accepts a signed balance batch once using its wallet-scoped state', async () => {
  const { input, getByName, reserve } = walletBalanceRequest();

  await expect(authenticateRequest(input)).resolves.toMatchObject({ ok: true });
  await expect(authenticateRequest(input)).resolves.toMatchObject({ ok: false, code: 'replay_detected', status: 409 });
  expect(getByName).toHaveBeenCalledWith(expect.stringMatching(/^mainnet:[0-9a-f]{64}$/));
  expect(reserve).toHaveBeenCalledWith(expect.stringMatching(/^nonce:[0-9a-f]{64}$/), '1', 120);
});

it('never reserves a nonce for a rate-limited request', async () => {
  const { input, reserve } = walletBalanceRequest(false);

  await expect(authenticateRequest(input)).resolves.toMatchObject({ ok: false, code: 'rate_limited', status: 429 });
  expect(reserve).not.toHaveBeenCalled();
});

it('fails closed if the request-state binding cannot reserve the nonce', async () => {
  const { input, reserve } = walletBalanceRequest();
  reserve.mockReset().mockRejectedValue(new Error('State unavailable'));

  await expect(authenticateRequest(input)).resolves.toMatchObject({ ok: false, code: 'state_unavailable', status: 503 });
});
