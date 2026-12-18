import type { ArenaNetwork } from '@/integrations/perps-arena/protocol';

/**
 * Both Arena profiles display USDC. The stake review identifies test funds before approval.
 */
export function arenaUnit(_network: ArenaNetwork | null | undefined): string {
  return 'USDC';
}
