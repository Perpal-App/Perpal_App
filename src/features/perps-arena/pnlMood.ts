import type { Icon3DName } from '@/assets/svg/icons3d/Icon3D';

import { pnlCents } from './markSeries';

export type PnlMood = 'thrilled' | 'happy' | 'neutral' | 'worried' | 'sad';

/**
 * A big swing, in cents: 0.5% of the $1,000 opening paper balance. A 30-second round at high leverage
 * crosses it; a small position rarely does, so the strongest faces stay a moment.
 */
const BIG_CENTS = 500n;

/** How a PnL feels, read from the figure as shown (to the cent), so a flat `$0.00` is always the flat face. */
export function pnlMood(micros: string): PnlMood {
  const cents = pnlCents(micros);
  if (cents === 0n) return 'neutral';
  if (cents > 0n) return cents >= BIG_CENTS ? 'thrilled' : 'happy';
  return -cents >= BIG_CENTS ? 'sad' : 'worried';
}

export const MOOD_ICON: Readonly<Record<PnlMood, Icon3DName>> = {
  thrilled: 'moodThrilled',
  happy: 'moodHappy',
  neutral: 'moodNeutral',
  worried: 'moodWorried',
  sad: 'sadFace',
};
