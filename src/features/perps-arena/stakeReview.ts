import { decimal, hasShortfall, type StakeGap } from '@/integrations/perps-arena/funds';
import type { ArenaSeat } from '@/integrations/perps-arena/protocol';
import { TOAST_MESSAGE_LIMIT } from '@/storage/appToast';

type Paired = Extract<ArenaSeat, { phase: 'paired' }>;
type Review = {
  seconds: number | null;
  action: 'wait' | 'check' | 'sign' | 'signed';
  note: string;
  shortfall?: string;
};

function missing(gap: StakeGap) {
  const usdc = decimal(gap.missingUsdc);
  const sol = decimal(gap.missingLamports, 9);
  const amounts = [
    ...(usdc !== '0' ? [usdc + ' USDC'] : []),
    ...(sol !== '0' ? [sol + ' SOL'] : []),
  ];
  const full = 'Add ' + amounts.join(' + ');
  // Preserve all base units in the accessible description. Never round a required top-up.
  const compact = amounts.map(amount => '+' + amount.replace(' ', '')).join(' ');
  const shortfall = full.length <= TOAST_MESSAGE_LIMIT ? full
    : compact.length <= TOAST_MESSAGE_LIMIT ? compact : 'Add USDC and SOL';
  return { shortfall, note: full + ' on devnet. Balances update automatically.' };
}

export function stakeReview(seat: Paired, now: number): Review {
  const f = seat.funding;
  const quote = f?.phase === 'review' ? f.quote : null;
  const seconds = quote ? Math.max(0, Math.ceil((quote.expires * 1_000 - now) / 1_000)) : null;
  if (!f || seconds === null || seconds <= 3) {
    const renewing = f?.renewed || f?.phase === 'failed' || seconds !== null;
    return {
      seconds, action: 'wait',
      note: renewing ? 'Refreshing stake… You’re still matched.' : 'Preparing your stake…',
    };
  }
  const gap = f.readiness;
  if (!gap) return { seconds, action: 'wait', note: 'Checking devnet balances…' };
  if (hasShortfall(gap)) {
    return { seconds, action: 'check', ...missing(gap) };
  }
  if (!gap.opponentReady) {
    return {
      seconds, action: 'check', shortfall: 'Opponent needs funds',
      note: 'Waiting for your opponent to add funds.',
    };
  }
  if (seat.agreed) return { seconds, action: 'signed', note: 'You signed. Waiting for your opponent.' };
  const note = seat.opponentAgreed ? 'Your opponent signed. Your turn.'
    : f.renewed ? 'Stake refreshed. Both players need to sign again.' : 'Both players sign to start.';
  return { seconds, action: 'sign', note };
}
