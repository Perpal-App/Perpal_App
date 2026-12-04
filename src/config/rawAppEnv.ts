export type RawAppEnv = {
  readonly cluster: string;
  readonly apiOrigin: string;
  readonly rpcPath: string;
  readonly publicRpcPath: string;
  readonly marketDataPath: string;
  readonly marketStreamPath: string;
  readonly fearGreedPath: string;
  readonly marketBriefingPath: string;
  readonly tokenPricesPath: string;
  readonly swapBuildPath: string;
  readonly phoenixApiOrigin: string;
  readonly phoenixAssetOrigin: string;
  readonly phoenixWsOrigin: string;
  readonly phoenixProgramId: string;
  readonly phoenixCentralState: string;
  readonly phoenixVault: string;
  readonly phoenixWithdrawalFeeUsdc: string;
  readonly usdcMint: string;
  readonly usdtMint: string;
  readonly telemetryEnabled: string;
  readonly telemetrySampleRate: string;
  readonly privyAppId: string;
  readonly privyClientId: string;
};

export function readRawAppEnv(): RawAppEnv {
  return {
    cluster: process.env.EXPO_PUBLIC_SOLANA_CLUSTER?.trim() ?? '',
    apiOrigin: process.env.EXPO_PUBLIC_API_ORIGIN?.trim() ?? '',
    rpcPath: process.env.EXPO_PUBLIC_RPC_PATH?.trim() ?? '',
    publicRpcPath: process.env.EXPO_PUBLIC_PUBLIC_RPC_PATH?.trim() ?? '',
    marketDataPath: process.env.EXPO_PUBLIC_MARKET_DATA_PATH?.trim() ?? '',
    marketStreamPath: process.env.EXPO_PUBLIC_MARKET_STREAM_PATH?.trim() ?? '',
    fearGreedPath: process.env.EXPO_PUBLIC_FEAR_GREED_PATH?.trim() ?? '',
    marketBriefingPath: process.env.EXPO_PUBLIC_MARKET_BRIEFING_PATH?.trim() ?? '',
    tokenPricesPath: process.env.EXPO_PUBLIC_TOKEN_PRICES_PATH?.trim() ?? '',
    swapBuildPath: process.env.EXPO_PUBLIC_SWAP_BUILD_PATH?.trim() ?? '',
    phoenixApiOrigin: process.env.EXPO_PUBLIC_PHOENIX_API_ORIGIN?.trim() ?? '',
    phoenixAssetOrigin: process.env.EXPO_PUBLIC_PHOENIX_ASSET_ORIGIN?.trim() ?? '',
    phoenixWsOrigin: process.env.EXPO_PUBLIC_PHOENIX_WS_ORIGIN?.trim() ?? '',
    phoenixProgramId: process.env.EXPO_PUBLIC_PHOENIX_PROGRAM_ID?.trim() ?? '',
    phoenixCentralState: process.env.EXPO_PUBLIC_PHOENIX_CENTRAL_STATE?.trim() ?? '',
    phoenixVault: process.env.EXPO_PUBLIC_PHOENIX_VAULT?.trim() ?? '',
    phoenixWithdrawalFeeUsdc:
      process.env.EXPO_PUBLIC_PHOENIX_WITHDRAWAL_FEE_USDC?.trim() ?? '',
    usdcMint: process.env.EXPO_PUBLIC_USDC_MINT?.trim() ?? '',
    usdtMint: process.env.EXPO_PUBLIC_USDT_MINT?.trim() ?? '',
    telemetryEnabled: process.env.EXPO_PUBLIC_TELEMETRY_ENABLED?.trim() ?? '',
    telemetrySampleRate: process.env.EXPO_PUBLIC_TELEMETRY_SAMPLE_RATE?.trim() ?? '',
    privyAppId: process.env.EXPO_PUBLIC_PRIVY_APP_ID?.trim() ?? '',
    privyClientId: process.env.EXPO_PUBLIC_PRIVY_CLIENT_ID?.trim() ?? '',
  };
}
