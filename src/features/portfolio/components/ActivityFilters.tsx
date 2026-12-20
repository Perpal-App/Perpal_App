import { StyleSheet, View } from 'react-native';

import type { Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { FilterChips, type FilterChipTone } from '@/components/ui/FilterChips';
import { SearchField } from '@/components/ui/SearchField';
import type { ActivityKind } from '@/features/portfolio/components/activityItems';
import { layout, spacing } from '@/theme/tokens';

export type ActivityFilter = 'all' | ActivityKind;

/**
 * The filters, in the order a reader scans them, each with the 3D mark its rows carry. Fixed rather
 * than derived from the history, so options never move under the thumb as events arrive.
 */
const FILTERS: readonly {
  readonly id: ActivityFilter;
  readonly label: string;
  readonly icon: Icon3DName;
  readonly tone: FilterChipTone;
}[] = [
  { id: 'all', label: 'All', icon: 'grid', tone: 'violet' },
  { id: 'trade', label: 'Trades', icon: 'trend', tone: 'green' },
  { id: 'arena', label: 'Arena', icon: 'swords', tone: 'violet' },
  { id: 'funding', label: 'Deposits', icon: 'deposit', tone: 'green' },
  { id: 'withdrawal', label: 'Sent', icon: 'withdraw', tone: 'orange' },
  { id: 'swap', label: 'Swaps', icon: 'swap', tone: 'violet' },
];

/** A filter's 3D mark, for the empty state when it matches nothing. */
export function activityFilterIcon(filter: ActivityFilter): Icon3DName {
  return FILTERS.find((option) => option.id === filter)?.icon ?? 'grid';
}

/** The name of a filter, for the summary line under the list. */
export function activityFilterLabel(filter: ActivityFilter): string {
  return FILTERS.find((option) => option.id === filter)?.label ?? 'All';
}

/** Names what the box searches: the token, the amount, and the day. */
const SEARCH_PLACEHOLDER = 'Search token, amount or date';

/**
 * Search and filters for the history, matching the markets screen: the white search pill, then the
 * filters as micro badges with their 3D marks, run edge to edge so the row can scroll sideways.
 */
export function ActivityFilters({
  filter,
  onFilterChange,
  onQueryChange,
  query,
}: {
  readonly filter: ActivityFilter;
  readonly onFilterChange: (filter: ActivityFilter) => void;
  readonly onQueryChange: (query: string) => void;
  readonly query: string;
}) {
  return (
    <View style={styles.controls}>
      <SearchField
        autoCapitalize="none"
        flush
        onChangeText={onQueryChange}
        placeholder={SEARCH_PLACEHOLDER}
        value={query}
      />
      <View style={styles.bleed}>
        <FilterChips chips={FILTERS} inset={layout.screenPaddingDense} onSelect={onFilterChange} selected={filter} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  controls: { gap: spacing.sm },
  // The screen pads its column; the chip row runs past it to the edges and insets its own content.
  bleed: { marginHorizontal: -layout.screenPaddingDense },
});
