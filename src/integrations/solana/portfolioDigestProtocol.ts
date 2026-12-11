export const PORTFOLIO_DIGEST_PATH = '/v1/portfolio/digest';
export const PORTFOLIO_DIGEST_OPERATION = 'portfolio.digest';
export const DIGEST_HOUR_MS = 3_600_000;
export const DIGEST_WINDOW_MS = 7 * 24 * DIGEST_HOUR_MS;
export const DIGEST_USD_DECIMALS = 6;

export type DigestDriver = {
  readonly kind: 'spot' | 'phoenix' | 'fees' | 'rent';
  readonly asset: string;
  readonly usdUnits: string;
};

export type DigestCoverage = 'complete' | 'spot_only' | 'partial_spot' | 'unavailable';

export type PortfolioDigest = {
  readonly startAtMs: number;
  readonly endAtMs: number;
  readonly updatedAtMs: number;
  readonly activityEndAtMs?: number;
  readonly coverage: DigestCoverage;
  readonly openingUsdUnits?: string | null;
  readonly closingUsdUnits?: string | null;
  readonly performanceUsdUnits: string | null;
  readonly moneyInUsdUnits: string | null;
  readonly moneyOutUsdUnits: string | null;
  readonly completedSwaps?: number | null;
  readonly completedPerps?: {
    readonly count: number;
    readonly netPnlUsdUnits: string | null;
  } | null;
  readonly usesCoinGeckoPrices?: boolean;
  readonly drivers: readonly DigestDriver[];
};

export function parsePortfolioDigest(value: unknown): PortfolioDigest {
  const report = value as Partial<PortfolioDigest> | null;
  if (report === null || typeof report !== 'object' || !Number.isSafeInteger(report.startAtMs) || !Number.isSafeInteger(report.endAtMs) ||
      !Number.isSafeInteger(report.updatedAtMs) || (report.startAtMs ?? 0) <= 0 ||
      (report.endAtMs ?? 0) <= (report.startAtMs ?? 0) ||
      (report.endAtMs ?? 0) - (report.startAtMs ?? 0) > DIGEST_WINDOW_MS ||
      (report.updatedAtMs ?? 0) < (report.endAtMs ?? 0) ||
      (report.activityEndAtMs !== undefined && (!Number.isSafeInteger(report.activityEndAtMs) ||
        report.activityEndAtMs < (report.endAtMs ?? 0) || report.activityEndAtMs > (report.updatedAtMs ?? 0))) ||
      !['complete', 'spot_only', 'partial_spot', 'unavailable'].some((coverage) => coverage === report.coverage) ||
      (report.openingUsdUnits !== undefined && !isUsdOrNull(report.openingUsdUnits)) ||
      (report.closingUsdUnits !== undefined && !isUsdOrNull(report.closingUsdUnits)) ||
      !isUsdOrNull(report.performanceUsdUnits) || !isUsdOrNull(report.moneyInUsdUnits) ||
      !isUsdOrNull(report.moneyOutUsdUnits) ||
      (report.completedSwaps != null && (!Number.isSafeInteger(report.completedSwaps) || report.completedSwaps < 0)) ||
      (report.usesCoinGeckoPrices !== undefined && typeof report.usesCoinGeckoPrices !== 'boolean') ||
      !validCompletedPerps(report.completedPerps) ||
      !Array.isArray(report.drivers) || report.drivers.length > 3 || !report.drivers.every(isDriver)) {
    throw new Error('Portfolio digest is unavailable.');
  }
  return report as PortfolioDigest;
}

function validCompletedPerps(value: PortfolioDigest['completedPerps']): boolean {
  return value === undefined || value === null ||
    (typeof value === 'object' && Number.isSafeInteger(value.count) && value.count >= 0 && isUsdOrNull(value.netPnlUsdUnits));
}

function isUsdOrNull(value: unknown): boolean {
  return value === null || (typeof value === 'string' && /^-?\d{1,36}$/u.test(value));
}

function isDriver(value: unknown): value is DigestDriver {
  const row = value as Partial<DigestDriver> | null;
  return row !== null && typeof row === 'object' && ['spot', 'phoenix', 'fees', 'rent'].some((kind) => kind === row.kind) &&
    typeof row.asset === 'string' && row.asset.length <= 44 && typeof row.usdUnits === 'string' && isUsdOrNull(row.usdUnits);
}
