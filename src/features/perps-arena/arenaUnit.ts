import type { ArenaNetwork } from '@/integrations/perps-arena/protocol';

/**
 * What an Arena stake is denominated in, from the lobby's network (the backend's `PERPS_ARENA_NETWORK`).
 * Devnet matches move test USDC: both stakes are locked on Solana devnet and the winner is paid both
 * (`arenaPayout.ts`). Mainnet matches are paper: no funds move, so the stake and prize are paper figures.
 * Never plain "USDC", which would read as real money.
 */
export function arenaUnit(network: ArenaNetwork | null | undefined): string {
  return network === 'devnet' ? 'test USDC' : 'paper USDC';
}
