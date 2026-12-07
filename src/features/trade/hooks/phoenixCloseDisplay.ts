import type { LivePositionFacts } from '@/features/trade/hooks/useLivePositions';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { readPhoenixPortfolioSnapshot, subscribePhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import {
  captureInAppNotificationScope, readInAppNotificationStatus, subscribeInAppNotifications,
} from '@/storage/inAppNotifications';

export function positionKey(position: PhoenixPosition): string {
  return `${position.subaccountIndex}:${position.symbol}:${position.side}`;
}

type ClosingPosition = { readonly position: PhoenixPosition; readonly facts: LivePositionFacts };

const closingPositions = new Map<string, ClosingPosition>();
const closingListeners = new Set<() => void>();

export function readClosingPosition(scope: string | null): ClosingPosition | null {
  return scope === null ? null : closingPositions.get(scope) ?? null;
}

export function subscribeToClosingPositions(listener: () => void) {
  closingListeners.add(listener);
  return () => { closingListeners.delete(listener); };
}

export function samePosition(a: PhoenixPosition, b: PhoenixPosition) {
  return positionKey(a) === positionKey(b) && a.positionSequenceNumber === b.positionSequenceNumber;
}

export function freezePosition(scope: string, display: ClosingPosition) {
  closingPositions.set(scope, display);
  closingListeners.forEach((listener) => listener());
  return () => {
    if (closingPositions.get(scope) !== display) return;
    closingPositions.delete(scope);
    closingListeners.forEach((listener) => listener());
  };
}

/** The root recovery monitor already watches the signed transaction and refreshes the portfolio. */
export function keepFrozenUntilSettled(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly clientOrderId: string;
  readonly position: PhoenixPosition;
  readonly release: () => void;
  readonly scopeToken: ReturnType<typeof captureInAppNotificationScope>;
}) {
  const { account, apiOrigin, clientOrderId, position, release, scopeToken } = input;
  const check = () => {
    const notification = readInAppNotificationStatus({ namespace: 'phoenix-order', value: clientOrderId });
    const portfolio = readPhoenixPortfolioSnapshot(apiOrigin, account);
    const positionGone = portfolio.status === 'ready' && portfolio.data?.initialized &&
      !portfolio.data.positions.some((current) => samePosition(current, position));
    if (!positionGone && notification !== 'failed' && notification !== 'cancelled' &&
        captureInAppNotificationScope() === scopeToken) return;
    unsubscribePortfolio();
    unsubscribeNotifications();
    release();
  };
  const unsubscribePortfolio = subscribePhoenixPortfolioSnapshot(apiOrigin, account, check);
  const unsubscribeNotifications = subscribeInAppNotifications(check);
  check();
}
