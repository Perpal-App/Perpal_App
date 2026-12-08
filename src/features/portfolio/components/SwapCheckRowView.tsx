import type { ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { SkeletonText } from '@/components/feedback/Skeleton';
import type { SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';
import { colors, motion, spacing, typography } from '@/theme/tokens';

const ICON = 24;
const VALUE_PLACEHOLDER = 96;
const CELL_PLACEHOLDER = 56;
const FADE_VALUE = FadeIn.duration(motion.valueFadeMs);
/**
 * One line, always. On iOS a long figure shrinks a touch (to 80%) instead of breaking; Android's version
 * of the same prop ignores the floor and shrank lines to an unreadable size, so there it stays one line
 * at its real size and the copy is kept short enough to fit.
 */
const ONE_LINE = Platform.OS === 'ios'
  ? { adjustsFontSizeToFit: true, minimumFontScale: 0.8, numberOfLines: 1 } as const
  : { numberOfLines: 1 } as const;

/** A titled group of the check (`Quote`, `About SOL`): its name, then its rows 8 apart. */
export function CheckSection({ children, title }: { readonly children: ReactNode; readonly title: string }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={1.3} numberOfLines={1} style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

/**
 * One full-width line of the check: its 3D mark, its name, and its figure at the right.
 *
 * Nothing here mounts, unmounts, or moves on its own: a figure that lands replaces its placeholder in the
 * same line height with a short fade, and a refreshed figure changes in place. The panel's folds own all
 * movement, so no two animations pull on the same frame.
 */
export function CheckRow({ row, reduceMotion }: { readonly row: SwapCheckRow; readonly reduceMotion: boolean }) {
  const fade = reduceMotion ? {} : { entering: FADE_VALUE };
  return (
    <View accessibilityLabel={describe(row)} accessible style={styles.row}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={row.icon} size={ICON} />
      </View>
      <View style={styles.rowText}>
        <View style={styles.rowLine}>
          <Text numberOfLines={1} style={styles.label}>{row.label}</Text>
          {row.value === null ? (
            <SkeletonText align="right" key="pending" metrics={typography.rowFigure} width={VALUE_PLACEHOLDER} />
          ) : (
          <Animated.Text {...fade} {...ONE_LINE} key="value" style={[styles.value, row.tone === 'down' && styles.down]}>
              {row.value}
            </Animated.Text>
          )}
        </View>
      </View>
    </View>
  );
}

/**
 * The token's figures two abreast, the way a stock's key statistics sit: the mark, then the name over its
 * figure, in two even columns. Keyed by slot, so a figure arriving shifts the ones after it in place
 * instead of remounting every line.
 */
export function CheckGrid({ rows, reduceMotion }: { readonly rows: readonly SwapCheckRow[]; readonly reduceMotion: boolean }) {
  const pairs: SwapCheckRow[][] = [];
  for (let index = 0; index < rows.length; index += 2) pairs.push(rows.slice(index, index + 2));
  return (
    <View style={styles.grid}>
      {pairs.map((pair, line) => (
        <View key={`line-${line}`} style={styles.gridLine}>
          {pair.map((row, cell) => <CheckCell key={`cell-${cell}`} reduceMotion={reduceMotion} row={row} />)}
          {pair.length === 1 ? <View style={styles.cell} /> : null}
        </View>
      ))}
    </View>
  );
}

function CheckCell({ row, reduceMotion }: { readonly row: SwapCheckRow; readonly reduceMotion: boolean }) {
  return (
    <View accessibilityLabel={describe(row)} accessible style={styles.cell}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={row.icon} size={ICON} />
      </View>
      <View style={styles.cellText}>
        <Text {...ONE_LINE} style={styles.cellLabel}>{row.label}</Text>
        {row.value === null ? (
          <SkeletonText key="pending" metrics={typography.positionStatValue} width={CELL_PLACEHOLDER} />
        ) : (
          <Animated.Text {...(reduceMotion ? {} : { entering: FADE_VALUE })} {...ONE_LINE} key="value" style={[styles.cellValue, row.tone === 'down' && styles.down]}>
            {row.value}
          </Animated.Text>
        )}
      </View>
    </View>
  );
}

function describe(row: SwapCheckRow): string {
  return `${row.label}, ${row.value ?? 'Loading'}`;
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs },
  // 6.27:1 on the panel.
  sectionTitle: { ...typography.checkSection, color: colors.textSecondary },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  rowText: { flex: 1, minWidth: 0 },
  // The figure never wraps or gives way; the name ends in an ellipsis first.
  rowLine: { minHeight: ICON, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // 6.27:1 on the panel.
  label: { ...typography.checkLabel, flexShrink: 1, color: colors.textSecondary },
  // 15.9:1 on the panel.
  value: { ...typography.rowFigure, flexShrink: 0, textAlign: 'right', color: colors.textPrimary },
  grid: { gap: spacing.sm },
  gridLine: { flexDirection: 'row', gap: spacing.sm },
  cell: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  cellText: { flex: 1, minWidth: 0 },
  // 6.27:1 on the panel.
  cellLabel: { ...typography.positionStatLabel, color: colors.textSecondary },
  cellValue: { ...typography.positionStatValue, color: colors.textPrimary },
  // 4.63:1 on the panel.
  down: { color: colors.negative },
});
