import type { ArenaNetwork } from '@/integrations/perps-arena/protocol';

/**
 * What an Arena stake is shown in: USDC on both networks. Devnet matches move test USDC on Solana devnet and
 * mainnet matches are paper; that is said once, by the network tag on the banners and seat covers ("Devnet ·
 * test funds", "Paper match"), not repeated beside every figure.
 */
export function arenaUnit(_network: ArenaNetwork | null | undefined): string {
  return 'USDC';
}
