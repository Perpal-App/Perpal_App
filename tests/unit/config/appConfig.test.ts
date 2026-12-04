import { parseAppConfig, type RawAppEnv } from '@/config/appConfig';

const VALID: RawAppEnv = {
  cluster: 'mainnet',
  apiOrigin: 'https://gateway.example',
  rpcPath: '/v1/rpc',
  publicRpcPath: '/v1/rpc/public',
  marketDataPath: '/v1/markets',
  marketStreamPath: '/v1/markets/stream',
  fearGreedPath: '/v1/sentiment/fear-greed',
  marketBriefingPath: '/v1/market-briefing',
  tokenPricesPath: '/v1/token-prices',
  swapBuildPath: '/v1/swap/build',
  phoenixApiOrigin: 'https://api.phoenix.fi',
  phoenixAssetOrigin: 'https://app.phoenix.fi',
  phoenixWsOrigin: 'wss://ws.phoenix.fi',
  phoenixProgramId: '11111111111111111111111111111111',
  phoenixCentralState: '11111111111111111111111111111111',
  phoenixVault: '11111111111111111111111111111111',
  phoenixWithdrawalFeeUsdc: '1',
  usdcMint: '11111111111111111111111111111111',
  usdtMint: '11111111111111111111111111111111',
  telemetryEnabled: 'false',
  telemetrySampleRate: '0',
  privyAppId: 'app-id',
  privyClientId: 'client-id',
};

function withEnv(overrides: Partial<RawAppEnv>): RawAppEnv {
  return { ...VALID, ...overrides };
}

function issueVariables(overrides: Partial<RawAppEnv>): readonly string[] {
  const result = parseAppConfig(withEnv(overrides));
  return result.ok ? [] : result.issues.map((issue) => issue.variable);
}

describe('parseAppConfig', () => {
  it('accepts the Phoenix mainnet configuration', () => {
    const result = parseAppConfig(VALID);

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.value.cluster).toBe('mainnet');
      expect(result.value.api.rpcUrl).toBe('https://gateway.example/v1/rpc');
      expect(result.value.api.publicRpcUrl).toBe(
        'https://gateway.example/v1/rpc/public',
      );
      expect(result.value.api.marketDataUrl).toBe(
        'https://gateway.example/v1/markets',
      );
      expect(result.value.api.marketHistoryUrl).toBe(
        'https://gateway.example/v1/markets/history',
      );
      expect(result.value.api.marketStreamUrl).toBe(
        'https://gateway.example/v1/markets/stream',
      );
      expect(result.value.api.fearGreedUrl).toBe(
        'https://gateway.example/v1/sentiment/fear-greed',
      );
      expect(result.value.api.marketBriefingUrl).toBe(
        'https://gateway.example/v1/market-briefing',
      );
      expect(result.value.perps.phoenixApiOrigin).toBe('https://api.phoenix.fi');
      expect(result.value.perps.phoenixAssetOrigin).toBe('https://app.phoenix.fi');
      expect(result.value.perps.phoenixWithdrawalFeeBaseUnits).toBe(1_000_000n);
    }
  });

  it('rejects every non-mainnet configuration', () => {
    expect(issueVariables({ cluster: 'testnet' })).toContain(
      'EXPO_PUBLIC_SOLANA_CLUSTER',
    );
  });

  it('rejects missing provider addresses and malformed paths', () => {
    const variables = issueVariables({
      phoenixProgramId: 'invalid',
      phoenixCentralState: 'invalid',
      phoenixApiOrigin: 'http://api.phoenix.fi',
      phoenixWsOrigin: 'https://ws.phoenix.fi',
      usdcMint: '',
      usdtMint: '',
      marketDataPath: 'v1/markets',
    });

    expect(variables).toEqual(
      expect.arrayContaining([
        'EXPO_PUBLIC_PHOENIX_PROGRAM_ID',
        'EXPO_PUBLIC_PHOENIX_CENTRAL_STATE',
        'EXPO_PUBLIC_PHOENIX_API_ORIGIN',
        'EXPO_PUBLIC_PHOENIX_WS_ORIGIN',
        'EXPO_PUBLIC_USDC_MINT',
        'EXPO_PUBLIC_USDT_MINT',
        'EXPO_PUBLIC_MARKET_DATA_PATH',
      ]),
    );
  });

  it('rejects unsafe origins and invalid telemetry sampling', () => {
    expect(issueVariables({ apiOrigin: 'http://gateway.example' })).toContain(
      'EXPO_PUBLIC_API_ORIGIN',
    );
    expect(issueVariables({ telemetrySampleRate: '2' })).toContain(
      'EXPO_PUBLIC_TELEMETRY_SAMPLE_RATE',
    );
    expect(issueVariables({ phoenixAssetOrigin: 'http://assets.example' })).toContain(
      'EXPO_PUBLIC_PHOENIX_ASSET_ORIGIN',
    );
  });

  it('requires both public Privy identifiers', () => {
    const variables = issueVariables({ privyAppId: '', privyClientId: '' });

    expect(variables).toEqual(
      expect.arrayContaining([
        'EXPO_PUBLIC_PRIVY_APP_ID',
        'EXPO_PUBLIC_PRIVY_CLIENT_ID',
      ]),
    );
  });
});
