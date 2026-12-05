import {
  addAmounts,
  amountFromBaseUnits,
  formatDetailedUsd,
  parseAmount,
  subtractAmounts,
  type Amount,
} from '@/domain/money/amount';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';

/**
 * Shared balance and PnL calculations. Missing inputs produce an unavailable figure.
 */

export type ValuedWallet = {
  readonly valuation: {
    readonly unpricedAssetCount: number;
    readonly usdBaseUnits: bigint;
  } | null;
};

type WalletPair = {
  readonly mainWallet: ValuedWallet | null;
  readonly tradingWallet: ValuedWallet | null;
};

export type FigureTone = 'negative' | 'plain' | 'positive';

/** USD valuation is priced at 6 decimals, matching the stablecoins it is quoted against. */
const USD_DECIMALS = 6;

export function walletFunds(wallet: ValuedWallet | null): Amount | null {
  return wallet === null || wallet.valuation === null
    ? null
    : amountFromBaseUnits(wallet.valuation.usdBaseUnits, USD_DECIMALS);
}

export function tradingEquity(portfolio: PhoenixPortfolioSnapshot | null): Amount | null {
  if (portfolio === null) return null;

  try {
    return parseAmount(portfolio.accountEquity, USD_DECIMALS);
  } catch {
    return null;
  }
}

/** Count both wallet balances and venue equity exactly once. */
export function totalFunds(
  balances: WalletPair | null,
  portfolio: PhoenixPortfolioSnapshot | null,
  legacyPortfolio: PhoenixPortfolioSnapshot | null = null,
): Amount | null {
  if (balances === null) return null;
  return sumAmounts(
    sumAmounts(walletFunds(balances.mainWallet), walletFunds(balances.tradingWallet)),
    sumAmounts(tradingEquity(portfolio), tradingEquity(legacyPortfolio)),
  );
}

/** Names how many holdings the valuation could not price, so a low total is explained not hidden. */
export function walletLabel(label: string, wallet: ValuedWallet | null): string {
  const count = wallet?.valuation?.unpricedAssetCount ?? 0;
  return count === 0 ? label : `${label} · ${count} unpriced`;
}

export function unrealizedPnl(portfolio: PhoenixPortfolioSnapshot | null): Amount | null {
  if (portfolio === null) return null;

  try {
    return subtractAmounts(
      parseAmount(portfolio.accountEquity, USD_DECIMALS),
      parseAmount(portfolio.totalCollateral, USD_DECIMALS),
    );
  } catch {
    return null;
  }
}

/**
 * The move as basis points of the deposited balance it was earned on.
 *
 * Integer maths on base units throughout: converting to a float first to divide would put rounding
 * error into a figure the reader will compare against the amount beside it. Null on a zero base,
 * because a percentage off zero is either infinity or a lie.
 */
export function unrealizedRate(
  portfolio: PhoenixPortfolioSnapshot | null,
  pnl: Amount | null,
): number | null {
  if (portfolio === null || pnl === null) return null;

  try {
    const base = parseAmount(portfolio.totalCollateral, USD_DECIMALS);
    if (base.baseUnits === 0n) return null;

    return Number((pnl.baseUnits * 10_000n) / base.baseUnits);
  } catch {
    return null;
  }
}

/** Null unless both parts are known: a total missing one of its halves is a wrong number. */
function sumAmounts(left: Amount | null, right: Amount | null): Amount | null {
  if (left === null || right === null) return null;

  try {
    return addAmounts(left, right);
  } catch {
    return null;
  }
}

export function money(value: Amount | null): string | null {
  return value === null ? null : formatDetailedUsd(value);
}

/** Signed only upward: `formatDetailedUsd` already carries the minus on a loss. */
export function signedMoney(value: Amount | null): string | null {
  const formatted = money(value);
  return formatted === null || value === null || value.baseUnits <= 0n
    ? formatted
    : `+${formatted}`;
}

/** Flat at exactly zero, so a dormant account is not tinted as though it had won or lost. */
export function amountTone(value: Amount | null): FigureTone {
  if (value === null || value.baseUnits === 0n) return 'plain';
  return value.baseUnits > 0n ? 'positive' : 'negative';
}

export function percent(basisPoints: number): string {
  const absolute = Math.abs(basisPoints);
  const sign = basisPoints > 0 ? '+' : basisPoints < 0 ? '-' : '';
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}%`;
}
