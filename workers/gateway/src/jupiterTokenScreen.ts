import type { TrendingSwapToken } from '../../../src/integrations/solana/swapTokenCatalogProtocol';
import { object, parseJupiterSwapToken } from './swapTokenMetadata';

/** The classic SPL token program. Token-2022 mints can carry transfer hooks and fees that block sells. */
const SPL_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
/** Below this much pooled liquidity a sale moves the price too far to call the token tradable. */
export const MIN_LIQUIDITY_USD = 100_000;

/**
 * Whether a Jupiter Tokens API v2 entry is safe to list, and its row data if so. Every rule is a field
 * Jupiter publishes (developers.jup.ag/docs/api-reference/tokens), read conservatively: a missing
 * field fails the rule rather than passing it.
 *
 * - `isVerified === true`: Jupiter's verified list, not merely tagged.
 * - No `audit.isSus`: Jupiter's suspicious flag (it is present only when set).
 * - `audit.freezeAuthorityDisabled === true`: nobody can freeze holders' accounts, the usual honeypot.
 * - `tokenProgram` is the classic SPL program: no Token-2022 transfer hooks or fees.
 * - `organicScoreLabel` is not `low`: trading is not mostly wash or bot volume.
 * - `liquidity` at least $100k.
 * - With `requireFixedSupply` (memecoins): `audit.mintAuthorityDisabled === true`, so no new supply.
 */
export function screenJupiterToken(value: unknown, requireFixedSupply: boolean): TrendingSwapToken | null {
  const token = object(value);
  if (token === null) return null;
  const audit = object(token.audit);
  if (token.isVerified !== true) return null;
  if (audit === null || 'isSus' in audit) return null;
  if (audit.freezeAuthorityDisabled !== true) return null;
  if (requireFixedSupply && audit.mintAuthorityDisabled !== true) return null;
  if (token.tokenProgram !== SPL_TOKEN_PROGRAM) return null;
  if (token.organicScoreLabel !== 'high' && token.organicScoreLabel !== 'medium') return null;
  if (!finite(token.liquidity) || token.liquidity < MIN_LIQUIDITY_USD) return null;
  return parseJupiterSwapToken(token);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
