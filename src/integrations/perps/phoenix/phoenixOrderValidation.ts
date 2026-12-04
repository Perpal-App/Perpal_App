import type {
  PhoenixMarket,
  PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';

export type PhoenixOrderAction = 'open' | 'close';
export type PhoenixOrderSide = 'long' | 'short';
export type PhoenixOrderType = 'market' | 'limit' | 'stop-market' | 'stop-limit';

export class PhoenixOrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhoenixOrderValidationError';
  }
}

export function validatePhoenixOrderDraft(input: {
  readonly action: PhoenixOrderAction;
  readonly collateral: string;
  readonly leverage: string;
  readonly market: PhoenixMarket;
  readonly orderPrice: string;
  readonly orderType: PhoenixOrderType;
  readonly side: PhoenixOrderSide;
  readonly snapshot: PhoenixMarketSnapshot;
  readonly stopLossPrice: string;
  readonly takeProfitPrice: string;
  readonly tpSlEnabled: boolean;
  readonly triggerPrice: string;
}): void {
  if (input.action === 'close' && input.orderType !== 'market') {
    throw new PhoenixOrderValidationError('Close now uses a reduce-only market order.');
  }
  const leverage = Number(input.leverage);
  if (input.action === 'open') {
    let collateral: bigint;
    try {
      collateral = parseDecimal(input.collateral.trim(), 6);
    } catch {
      throw new PhoenixOrderValidationError('Enter a valid USDC collateral amount with up to 6 decimals.');
    }
    if (collateral <= 0n) throw new PhoenixOrderValidationError('Enter collateral greater than zero.');
    if (!Number.isInteger(leverage) || leverage < 1 || leverage > input.market.maxLeverage) {
      throw new PhoenixOrderValidationError(`Choose leverage from 1× to ${input.market.maxLeverage}×.`);
    }
  }
  if (input.tpSlEnabled && input.takeProfitPrice.trim().length === 0 && input.stopLossPrice.trim().length === 0) {
    throw new PhoenixOrderValidationError('Enter a take-profit or stop-loss price.');
  }
  if (isStopOrder(input.orderType) && input.tpSlEnabled) {
    throw new PhoenixOrderValidationError('TP/SL cannot be attached to a stop entry order.');
  }
  const mark = input.snapshot.price.baseUnits;
  orderPrices({
    action: input.action,
    decimals: input.snapshot.price.decimals,
    mark,
    orderPrice: input.orderPrice,
    orderType: input.orderType,
    side: input.side,
    tickSize: input.market.tickSize,
    triggerPrice: input.triggerPrice,
  });
  if (input.tpSlEnabled && input.takeProfitPrice.trim().length > 0) {
    validateTriggerPrice(input.takeProfitPrice, 'Take-profit', input.side, 'take-profit', mark, input.market.tickSize, input.snapshot.price.decimals);
  }
  if (input.tpSlEnabled && input.stopLossPrice.trim().length > 0) {
    validateTriggerPrice(input.stopLossPrice, 'Stop-loss', input.side, 'stop-loss', mark, input.market.tickSize, input.snapshot.price.decimals);
  }
}

export function orderPrices(input: {
  readonly action: PhoenixOrderAction;
  readonly decimals: number;
  readonly mark: bigint;
  readonly orderPrice: string | undefined;
  readonly orderType: PhoenixOrderType;
  readonly side: PhoenixOrderSide;
  readonly tickSize: string;
  readonly triggerPrice: string | undefined;
}) {
  const needsLimit = input.orderType === 'limit' || input.orderType === 'stop-limit';
  const needsTrigger = isStopOrder(input.orderType);
  const order = needsLimit
    ? requestedPrice(input.orderPrice, 'Limit price', input.tickSize, input.decimals)
    : null;
  const trigger = needsTrigger
    ? requestedPrice(input.triggerPrice, 'Trigger price', input.tickSize, input.decimals)
    : null;
  if (trigger !== null) validateStopDirection(trigger, input.mark, signedSide(input.action, input.side));
  if (trigger !== null && order !== null) {
    const invalid = signedSide(input.action, input.side) === 'bid' ? order < trigger : order > trigger;
    if (invalid) {
      throw new PhoenixOrderValidationError(
        `Stop-limit price must be ${signedSide(input.action, input.side) === 'bid' ? 'at or above' : 'at or below'} the trigger price.`,
      );
    }
  }
  return {
    orderBaseUnits: order,
    orderPrice: order === null ? null : formatDecimal(order, input.decimals),
    triggerBaseUnits: trigger,
    triggerPrice: trigger === null ? null : formatDecimal(trigger, input.decimals),
  };
}

/**
 * Which side of the mark a take-profit or stop-loss has to sit on.
 *
 * The single statement of the rule. `validateTriggerPrice` enforces it, and the order ticket's
 * auto-close panel states it before anything is typed — so the hint a reader is shown can never
 * disagree with the check their order will actually face.
 */
export function triggerSideOfMark(
  kind: 'take-profit' | 'stop-loss',
  side: PhoenixOrderSide,
): 'above' | 'below' {
  return (kind === 'take-profit' ? side === 'long' : side === 'short') ? 'above' : 'below';
}

export function validateTriggerPrice(
  value: string,
  label: string,
  side: PhoenixOrderSide,
  kind: 'take-profit' | 'stop-loss',
  mark: bigint,
  tickSize: string,
  decimals: number,
): string {
  const price = requestedPrice(value, label, tickSize, decimals);
  const above = triggerSideOfMark(kind, side) === 'above';
  if ((above && price <= mark) || (!above && price >= mark)) {
    throw new PhoenixOrderValidationError(`${label} must be ${above ? 'above' : 'below'} the current mark.`);
  }
  return formatDecimal(price, decimals);
}

export function validateStopDirection(trigger: bigint, mark: bigint, side: 'bid' | 'ask'): void {
  const invalid = side === 'bid' ? trigger <= mark : trigger >= mark;
  if (invalid) {
    throw new PhoenixOrderValidationError(
      `Trigger price must be ${side === 'bid' ? 'above' : 'below'} the current mark.`,
    );
  }
}

export function signedSide(action: PhoenixOrderAction, side: PhoenixOrderSide): 'bid' | 'ask' {
  if (action === 'open') return side === 'long' ? 'bid' : 'ask';
  return side === 'long' ? 'ask' : 'bid';
}

export function isStopOrder(orderType: PhoenixOrderType): boolean {
  return orderType === 'stop-market' || orderType === 'stop-limit';
}

export function parseDecimal(value: string, decimals: number): bigint {
  if (!/^\d+(?:\.\d+)?$/u.test(value)) throw new Error('Phoenix decimal value is invalid.');
  const [whole = '0', fraction = ''] = value.split('.');
  if (fraction.length > decimals) throw new Error('Phoenix decimal precision is unsupported.');
  return BigInt(`${whole}${fraction.padEnd(decimals, '0')}`);
}

export function formatDecimal(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString();
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0');
  const whole = (value < 0n ? '-' : '') + digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals).replace(/0+$/u, '');
  return fraction.length === 0 ? whole : `${whole}.${fraction}`;
}

function requestedPrice(value: string | undefined, label: string, tickSize: string, decimals: number): bigint {
  let price: bigint;
  try {
    price = parseDecimal(value?.trim() ?? '', decimals);
  } catch {
    throw new PhoenixOrderValidationError(`${label} is not a valid price.`);
  }
  const tick = parseDecimal(tickSize, decimals);
  if (price <= 0n || tick <= 0n || price % tick !== 0n) {
    throw new PhoenixOrderValidationError(`${label} must be a positive multiple of the ${tickSize} tick size.`);
  }
  return price;
}
