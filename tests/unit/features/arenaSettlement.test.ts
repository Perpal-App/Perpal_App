import { Children, isValidElement } from 'react';

import { SettlementActions } from '@/features/perps-arena/components/Settlement';
import { settlementReturn } from '@/features/perps-arena/settlementReturn';
import type { Funding } from '@/integrations/perps-arena/funds';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';

jest.mock('@/components/feedback/Loader', () => ({ Loader: () => null }));
jest.mock('@/components/ui/ChunkyButton', () => ({ ChunkyButton: () => null }));
jest.mock('@/features/perps-arena/components/ButtonCountdown', () => ({ ButtonCountdown: () => null }));
jest.mock('@/features/perps-arena/components/StatKey', () => ({ StatKey: () => null }));
jest.mock('react-native-reanimated', () => ({
  FadeIn: { duration: () => null }, FadeOut: { duration: () => null },
}));

type Seat = Extract<ArenaSeat, { phase: 'game' }>;
function result(phase: Funding['phase']): Seat {
  return {
    phase: 'game', id: 'round', expiresAt: 90_000, stake: '1', record: 'confirmed',
    game: {
      startsAt: 1, prices: [], side: null, entry: null, equity: '1000000000',
      entries: 0, sequence: 0, pending: null,
      result: { outcome: 'tie', reason: 'time', until: 45_000, requested: false, invited: false,
        opponentEquity: '1000000000' },
    },
    funding: {
      phase, reviewed: false, quote: null, issue: null, moveHash: null,
      payout: null, slot: null, usdc: null, lamports: null, cost: null,
      ...(phase === 'paid' ? { slot: 10, payout: '1000000', usdc: '1000000', lamports: '0', cost: '0' } : {}),
    },
  };
}

type Button = { label: string; disabled?: boolean; interactionLocked?: boolean; onPress: () => void };
function actions(seat: Seat, now: number, offline = false, busy = false) {
  const onAction = jest.fn();
  const row = SettlementActions({ seat, now, offline, busy, onAction });
  const buttons = Children.toArray(row?.props.children).flatMap(item =>
    isValidElement<Button>(item) && item.props.label ? [item.props] : []);
  return { buttons, onAction };
}

it('keeps rematch and early settlement available through the vote', () => {
  const { buttons } = actions(result('result'), 44_999);
  expect(buttons.map(b => b.label)).toEqual(['Rematch', 'Settle now']);
});

it.each(['result', 'settling', 'refresh', 'paid'] as const)(
  'allows local navigation out of %s, even without connectivity', phase => {
    const seat = result(phase);
    const { buttons, onAction } = actions(seat, 45_000, true);
    const back = buttons.find(b => b.label === 'Back to lobby')!;
    expect(back.disabled || back.interactionLocked).toBeFalsy();
    back.onPress();
    expect(onAction).toHaveBeenCalledWith({ action: 'dismiss', id: 'round' });
    expect(actions(seat, 45_000, false, true).buttons[0]!.interactionLocked).toBe(true);
  },
);

it('waits for the same verified, balance-refreshed result before releasing the seat', () => {
  expect(settlementReturn(result('result'), 'round')).toBe('pending');
  expect(settlementReturn(result('settling'), 'round')).toBe('pending');
  expect(settlementReturn(result('refresh'), 'round')).toBe('refresh');
  expect(settlementReturn(result('paid'), 'round')).toBe('dismiss');
  expect(settlementReturn(result('paid'), 'new round')).toBeNull();
  expect(settlementReturn(result('paid'), null)).toBeNull();
  expect(settlementReturn(result('playing'), 'round')).toBeNull();
  expect(settlementReturn(null, 'round')).toBeNull();
  const playing = result('playing');
  playing.game.result = null;
  expect(settlementReturn(playing, 'round')).toBeNull();
});
