import { validatePublicRpcPayload, validateRpcPayload } from '../../../workers/gateway/src/rpcValidation';

describe('public RPC validation', () => {
  it('allows the blockhash read required to prepare a transaction', () => {
    expect(validatePublicRpcPayload({
      id: 'transaction-blockhash',
      jsonrpc: '2.0',
      method: 'getLatestBlockhash',
      params: [{ commitment: 'confirmed' }],
    }).ok).toBe(true);
  });
});

it('routes the signed order fee and simulation batch as a heavy read', () => {
  const requests = [
    { id: 'network-fee', jsonrpc: '2.0', method: 'getFeeForMessage', params: ['message'] },
    { id: 'preflight', jsonrpc: '2.0', method: 'simulateTransaction', params: ['transaction'] },
  ];
  expect(validateRpcPayload(requests)).toMatchObject({
    ok: true, methodClass: 'heavy-read', batchRequests: requests,
  });
});
