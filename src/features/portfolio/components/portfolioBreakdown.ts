import type { Asset, Holdings } from '@/features/portfolio/components/AssetList';
import { light } from '@/theme/tokens';

/** How many slices the ring draws before the rest are folded into one grey "Other". */
const MAX_SLICES = 5;

export type BreakdownSlice = {
  readonly id: string;
  /** What it is (`USDC`, `SOL`, `Trading Account`) and where it is held. */
  readonly label: string;
  readonly detail: string;
  readonly usdBaseUnits: bigint;
  /** Its share of the total, in basis points. */
  readonly shareBps: number;
  readonly color: string;
  readonly logoUrl: string | null;
};

export type Breakdown = { readonly totalBaseUnits: bigint; readonly slices: readonly BreakdownSlice[] };

/**
 * The account's priced holdings as shares of its total, largest first: wallet tokens, the Trading Account
 * and anything in the previous wallet, each its own slice in the analysis series, the small ones past the
 * fifth folded into one grey "Other". Unpriced holdings are left out, since they have no share to show.
 */
export function portfolioBreakdown(holdings: Holdings): Breakdown {
  const all: readonly { readonly asset: Asset; readonly label: string; readonly detail: string }[] = [
    ...holdings.wallet.map((asset) => ({ asset, label: asset.symbol, detail: 'Wallet' })),
    ...(holdings.trading === undefined ? [] : [{ asset: holdings.trading, label: 'Trading Account', detail: 'USDC' }]),
    ...holdings.previous.map((asset) => ({ asset, label: asset.symbol, detail: 'Previous wallet' })),
    ...holdings.previousTrading.map((asset) => ({ asset, label: 'Previous trading', detail: 'USDC' })),
  ];
  const priced = all
    .filter((entry) => entry.asset.usdBaseUnits !== null && entry.asset.usdBaseUnits > 0n)
    .sort((left, right) => (right.asset.usdBaseUnits! > left.asset.usdBaseUnits! ? 1 : -1));
  const total = priced.reduce((sum, entry) => sum + entry.asset.usdBaseUnits!, 0n);
  if (total === 0n) return { totalBaseUnits: 0n, slices: [] };
  const share = (value: bigint) => Number((value * 10_000n) / total);
  const shown = priced.slice(0, priced.length > MAX_SLICES + 1 ? MAX_SLICES : MAX_SLICES + 1);
  const rest = priced.slice(shown.length);
  const slices: BreakdownSlice[] = shown.map((entry, index) => ({
    id: entry.asset.id,
    label: entry.label,
    detail: entry.detail,
    usdBaseUnits: entry.asset.usdBaseUnits!,
    shareBps: share(entry.asset.usdBaseUnits!),
    color: light.analysisSeries[index % light.analysisSeries.length] ?? light.analysisOther,
    logoUrl: entry.asset.logoUrl,
  }));
  if (rest.length > 0) {
    const value = rest.reduce((sum, entry) => sum + entry.asset.usdBaseUnits!, 0n);
    slices.push({
      id: 'other',
      label: 'Other',
      detail: `${rest.length} more`,
      usdBaseUnits: value,
      shareBps: share(value),
      color: light.analysisOther,
      logoUrl: null,
    });
  }
  return { totalBaseUnits: total, slices };
}
