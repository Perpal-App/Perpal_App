import {
  addAmounts,
  amountFromBaseUnits,
  formatDetailedUsd,
  parseAmount,
  type Amount,
} from '@/domain/money/amount';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';

/**
 * Shared balance calculations. Missing inputs produce an unavailable figure.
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

type PortfolioEquity = Pick<PhoenixPortfolioSnapshot, 'accountEquity'>;

/** USD valuation is priced at 6 decimals, matching the stablecoins it is quoted against. */
const USD_DECIMALS = 6;

function walletFunds(wallet: ValuedWallet | null): Amount | null {
  return wallet === null || wallet.valuation === null
    ? null
    : amountFromBaseUnits(wallet.valuation.usdBaseUnits, USD_DECIMALS);
}

function tradingEquity(portfolio: PortfolioEquity | null): Amount | null {
  if (portfolio === null) return null;

  try {
    return parseAmount(portfolio.accountEquity, USD_DECIMALS);
  } catch {
    return null;
  }
}

/**
 * Include the previous wallet and its equity only when that account exists.
 * An undefined previous portfolio means there is no previous account. Null means its equity is unknown.
 */
export function totalFunds(
  balances: WalletPair | null,
  portfolio: PortfolioEquity | null,
  legacyPortfolio: PortfolioEquity | null | undefined,
): Amount | null {
  if (balances === null) return null;
  const current = sumAmounts(walletFunds(balances.mainWallet), tradingEquity(portfolio));
  if (legacyPortfolio === undefined) return current;

  const previous = sumAmounts(walletFunds(balances.tradingWallet), tradingEquity(legacyPortfolio));
  return sumAmounts(current, previous);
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

