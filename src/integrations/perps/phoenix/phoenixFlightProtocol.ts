export const PHOENIX_FLIGHT_CONFIG_PATH = '/v1/phoenix/flight';
export const PHOENIX_FLIGHT_SIGN_PATH = '/v1/phoenix/flight/sign';
export const PHOENIX_FLIGHT_CONFIG_OPERATION = 'phoenix.flight_config';
export const PHOENIX_FLIGHT_SIGN_OPERATION = 'phoenix.flight_sign';

export type PhoenixFlightConfig = {
  readonly builderAuthority: string;
  readonly onboarderAddress: string;
  readonly lookupTables: readonly string[];
};
