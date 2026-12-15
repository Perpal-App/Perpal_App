import type { Href } from 'expo-router';
export { useArenaActivity } from './hooks/arenaActivity';

// Both launchers target the signed-in root screen, even before Expo regenerates the local route list.
export const PERPS_ARENA_ROUTE = '/perps-arena' as Href;
