import { FilterChips } from '@/components/ui/FilterChips';
import { layout } from '@/theme/tokens';

export type MarketFilter = 'all' | 'gainers' | 'losers' | 'favorites';

/** The markets list's filters as micro badges (`FilterChips`), with counts where they are known. */
export function MarketFilters({
  counts,
  filter,
  inset = layout.screenPadding,
  onFilter,
}: {
  readonly counts: Partial<Record<MarketFilter, number>>;
  readonly filter: MarketFilter;
  /** Where the first chip starts: the screen's content gutter. */
  readonly inset?: number;
  readonly onFilter: (next: MarketFilter) => void;
}) {
  return (
    <FilterChips
      chips={[
        { id: 'all', label: 'All', icon: 'grid', tone: 'violet' },
        { id: 'gainers', label: 'Gainers', icon: 'up', tone: 'green', count: counts.gainers },
        { id: 'losers', label: 'Losers', icon: 'down', tone: 'red', count: counts.losers },
        { id: 'favorites', label: 'Favorites', icon: 'star', tone: 'gold', count: counts.favorites },
      ]}
      inset={inset}
      onSelect={onFilter}
      selected={filter}
    />
  );
}
