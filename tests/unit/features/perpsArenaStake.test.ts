import { StakeButton } from '@/features/perps-arena/components/StakeApproval';
import { stakeReview } from '@/features/perps-arena/stakeReview';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { approveStake } from '@/integrations/perps-arena/stake';
import { TOAST_MESSAGE_LIMIT } from '@/storage/appToast';
import type { TradingSession } from '@/wallet/trading/TradingSessionContext';

// Exercise the real TSX transform and action binding, without starting a native animation or wallet session.
jest.mock('@/assets/svg/line/LineIcon', () => ({ LineIcon: () => null }));
jest.mock('@/components/feedback/Loader', () => ({ Loader: () => null }));
jest.mock('@/components/motion/RollingText', () => ({ RollingText: () => null }));
jest.mock('@/components/ui/ChunkyButton', () => ({ ChunkyButton: () => null }));
jest.mock('react-native-reanimated', () => ({
  FadeIn: { duration: () => null }, FadeOut: { duration: () => null },
}));

const now = 100_000;
type Paired = Extract<ArenaSeat, { phase: 'paired' }>;
function pair(missingUsdc = '0', missingLamports = '0'): Paired {
  return {
    id: 'room', revision: 2, phase: 'paired', mode: 'private', stake: '1.25',
    agreed: false, opponentAgreed: false, expiresAt: now + 120_000,
    funding: {
      phase: 'review', reviewed: false, renewed: true,
      quote: {
        expires: 155, blockhash: 'block', height: 123, index: 0,
        pair: [{ wallet: 'first', key: 'one' }, { wallet: 'second', key: 'two' }],
      },
      readiness: { missingUsdc, missingLamports, opponentReady: true },
      slot: null, usdc: null, lamports: null, payout: null, cost: null, issue: null, moveHash: null,
    },
  };
}

function button(seat: Paired, time = now, busy = false) {
  const onAction = jest.fn();
  const element = StakeButton({ seat, now: time, busy, onAction, unit: 'USDC' });
  if (!element) throw new Error('Missing stake control.');
  const props = element.props as { onPress: () => void; interactionLocked?: boolean; loading?: boolean };
  return { onAction, locked: !!(props.interactionLocked || props.loading), press: props.onPress };
}

describe('Arena stake approval', () => {
  it('binds a single tap to the displayed revision only when both wallets are ready', () => {
    const ready = button(pair());
    expect(ready.locked).toBe(false);
    expect(ready.onAction).not.toHaveBeenCalled();
    ready.press();
    expect(ready.onAction).toHaveBeenCalledTimes(1);
    expect(ready.onAction).toHaveBeenCalledWith({ action: 'ready', id: 'room', revision: 2 });
    expect(button(pair(), now, true).locked).toBe(true);
    expect(stakeReview({ ...pair(), agreed: true }, now).action).toBe('signed');
    expect(stakeReview(pair(), 155_000).action).toBe('wait');
    const waiting = pair();
    waiting.funding!.readiness!.opponentReady = false;
    expect(stakeReview(waiting, now).action).toBe('check');
  });

  it('stops missing, outdated or insufficient balance checks before the wallet opens', async () => {
    const phoenixSigner = jest.fn();
    const session = { phoenixSigner } as unknown as TradingSession;
    const seat = pair();
    const lobby = {
      seat, network: 'devnet' as const, now, waiting: { '1': 0, '2': 0, '5': 0, '10': 0 },
    };
    const approve = (revision: number) => approveStake(
      session, seat.funding!.quote!.pair[0], lobby, seat.id, revision, new AbortController().signal,
    );
    await expect(approve(1)).rejects.toMatchObject({ code: 'arena_changed' });
    for (const readiness of [null, pair('0', '15000000').funding!.readiness!,
      { missingUsdc: '0', missingLamports: '0', opponentReady: false }]) {
      seat.funding!.readiness = readiness;
      await expect(approve(2)).rejects.toMatchObject({ code: 'arena_balances' });
    }
    delete seat.funding!.readiness;
    await expect(approve(2)).rejects.toMatchObject({ code: 'arena_balances' });
    expect(phoenixSigner).not.toHaveBeenCalled();
  });

  it('keeps exact large custom shortfalls in the accessible description', () => {
    const seat = pair('9223372036854775807', '14999999');
    seat.stake = '9223372036854.775807';
    const review = stakeReview(seat, now);
    expect(review.shortfall!.length).toBeLessThanOrEqual(TOAST_MESSAGE_LIMIT);
    expect(review.note).toContain('9223372036854.775807 USDC + 0.014999999 SOL');
  });

  it.each([
    ['0', '15000000', 'Add 0.015 SOL'],
    ['250000', '0', 'Add 0.25 USDC'],
    ['1250000', '7500000', 'Add 1.25 USDC + 0.0075 SOL'],
    ['1', '1', '+0.000001USDC +0.000000001SOL'],
  ])('shows a short top-up message for %s and %s base units', (usdc, sol, message) => {
    const seat = pair(usdc, sol);
    const review = stakeReview(seat, now);
    expect(review.shortfall).toBe(message);
    expect(review.shortfall!.length).toBeLessThanOrEqual(TOAST_MESSAGE_LIMIT);
    expect(review.action).toBe('check');
  });
});
