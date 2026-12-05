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

/** USD valuation is priced at 6 decimals, matching the stablecoins it is quoted against. */
const USD_DECIMALS = 6;

function walletFunds(wallet: ValuedWallet | null): Amount | null {
  return wallet === null || wallet.valuation === null
    ? null
    : amountFromBaseUnits(wallet.valuation.usdBaseUnits, USD_DECIMALS);
}

function tradingEquity(portfolio: PhoenixPortfolioSnapshot | null): Amount | null {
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

