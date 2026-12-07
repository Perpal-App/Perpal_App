import type { PhoenixOrderSide } from './phoenixOrderValidation';
import { formatDecimal, parseDecimal, PhoenixOrderValidationError } from './phoenixOrderValidation';
import type { PhoenixPortfolioSnapshot, PhoenixPosition } from './phoenixPortfolio';

const PRECISION = 10;

export function phoenixEntryMarginMode(isolatedOnly: boolean, position?: PhoenixPosition) {
  return isolatedOnly ? 'isolated' : position?.marginMode ?? 'cross';
}

export function phoenixEntryPosition(portfolio: PhoenixPortfolioSnapshot, symbol: string) {
  const matches = portfolio.positions.filter((position) => position.symbol === symbol);
  if (matches.length > 1) throw new PhoenixOrderValidationError('Close duplicate positions first.');
  return matches[0];
}

export type PhoenixPositionChange = {
  readonly kind: 'increase' | 'reduce' | 'close' | 'reverse';
  readonly previous: Pick<PhoenixPosition, 'amount' | 'entryPrice' | 'side' | 'positionSequenceNumber' | 'subaccountIndex'>;
  readonly projectedAmount: string;
  readonly projectedEntryPrice: string | null;
};

export function projectPhoenixPositionChange(
  position: PhoenixPosition, side: PhoenixOrderSide, added: bigint, price: bigint,
): PhoenixPositionChange {
  const current = parseDecimal(position.amount, PRECISION);
  const oldPrice = parseDecimal(position.entryPrice, PRECISION);
  const sameSide = position.side === side;
  const net = sameSide ? current + added : current - added;
  const kind = sameSide ? 'increase' : net > 0n ? 'reduce' : net === 0n ? 'close' : 'reverse';
  const entry = sameSide ? (current * oldPrice + added * price) / net : net > 0n ? oldPrice : price;
  const { amount, entryPrice, positionSequenceNumber, subaccountIndex } = position;
  return {
    kind,
    previous: { amount, entryPrice, side: position.side, positionSequenceNumber, subaccountIndex },
    projectedAmount: formatDecimal(net < 0n ? -net : net, PRECISION),
    projectedEntryPrice: net === 0n ? null : formatDecimal(entry, PRECISION),
  };
}

export function assertPhoenixEntryPosition(
  portfolio: PhoenixPortfolioSnapshot, symbol: string, change: PhoenixPositionChange | null, subaccountIndex: number,
) {
  const position = phoenixEntryPosition(portfolio, symbol);
  const previous = change?.previous;
  if (previous === undefined ? position !== undefined : position === undefined ||
      position.subaccountIndex !== subaccountIndex || position.subaccountIndex !== previous.subaccountIndex ||
      position.side !== previous.side || position.amount !== previous.amount ||
      position.positionSequenceNumber !== previous.positionSequenceNumber || position.entryPrice !== previous.entryPrice) {
    throw new PhoenixOrderValidationError('Position changed. Review again.');
  }
  if (portfolio.orders.some((order) => order.symbol === symbol &&
      (position === undefined || order.subaccountIndex !== subaccountIndex))) {
    throw new PhoenixOrderValidationError('Cancel the open order first.');
  }
}
