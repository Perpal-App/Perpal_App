import {
  freezePosition, keepFrozenUntilSettled, readClosingPosition,
} from '@/features/trade/hooks/phoenixCloseDisplay';
import type { PhoenixPortfolioSnapshot, PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { readPhoenixPortfolioSnapshot, subscribePhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { captureInAppNotificationScope, readInAppNotificationStatus, subscribeInAppNotifications } from '@/storage/inAppNotifications';

jest.mock('@/integrations/perps/phoenix/phoenixPortfolioStore', () => ({
  readPhoenixPortfolioSnapshot: jest.fn(),
  subscribePhoenixPortfolioSnapshot: jest.fn(),
}));
jest.mock('@/storage/inAppNotifications', () => ({
  captureInAppNotificationScope: jest.fn(),
  readInAppNotificationStatus: jest.fn(),
  subscribeInAppNotifications: jest.fn(),
}));

const position: PhoenixPosition = {
  symbol: 'BTC', side: 'short', amount: '0.01', entryPrice: '47000', margin: '100', funding: '0',
  marginMode: 'cross', subaccountIndex: 0, positionSequenceNumber: '2', liquidationPrice: '52000',
  unrealizedPnl: null, openedAtMs: null,
};
const display = { position, facts: { leverage: 5, market: null, snapshot: null } };

function portfolio(positions: readonly PhoenixPosition[], status: 'ready' | 'stale' = 'ready') {
  jest.mocked(readPhoenixPortfolioSnapshot).mockReturnValue({
    data: { initialized: true, positions } as PhoenixPortfolioSnapshot, status, updatedAtMs: 1,
  });
}

function startClose() {
  jest.clearAllMocks();
  const unsubscribePortfolio = jest.fn();
  const unsubscribeNotifications = jest.fn();
  const scopeToken = 'owner' as NonNullable<ReturnType<typeof captureInAppNotificationScope>>;
  jest.mocked(subscribePhoenixPortfolioSnapshot).mockReturnValue(unsubscribePortfolio);
  jest.mocked(subscribeInAppNotifications).mockReturnValue(unsubscribeNotifications);
  jest.mocked(captureInAppNotificationScope).mockReturnValue(scopeToken);
  jest.mocked(readInAppNotificationStatus).mockReturnValue('submitted');
  portfolio([position]);
  const release = freezePosition('close-scope', display);
  keepFrozenUntilSettled({
    account: 'wallet', apiOrigin: 'api', clientOrderId: 'close-1', position, release, scopeToken,
  });
  return {
    portfolioChanged: jest.mocked(subscribePhoenixPortfolioSnapshot).mock.calls[0]?.[2],
    notificationChanged: jest.mocked(subscribeInAppNotifications).mock.calls[0]?.[0],
    unsubscribePortfolio, unsubscribeNotifications,
  };
}

it('keeps the tap-time display through submission until a ready snapshot loses the old position', () => {
  const { notificationChanged, portfolioChanged, unsubscribePortfolio } = startClose();
  jest.mocked(readInAppNotificationStatus).mockReturnValue('confirmed');
  notificationChanged?.();
  expect(readClosingPosition('close-scope')).toBe(display);
  portfolio([], 'stale');
  portfolioChanged?.();
  expect(readClosingPosition('close-scope')).toBe(display);
  portfolio([{ ...position, positionSequenceNumber: '3' }]);
  portfolioChanged?.();
  expect(readClosingPosition('close-scope')).toBeNull();
  expect(unsubscribePortfolio).toHaveBeenCalledTimes(1);
});

it('releases the frozen display after a failed close while the position is still open', () => {
  const { notificationChanged, unsubscribeNotifications } = startClose();
  jest.mocked(readInAppNotificationStatus).mockReturnValue('failed');
  notificationChanged?.();
  expect(readClosingPosition('close-scope')).toBeNull();
  expect(unsubscribeNotifications).toHaveBeenCalledTimes(1);
});
