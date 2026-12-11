import { Children, Fragment, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { FitText } from '@/components/ui/FitText';
import type { SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';
import { colors, interfaceType, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

/** One mark size for every line, so the quote's names and the grid's names start on one column. */
const ICON = dp(20);
const VALUE_PLACEHOLDER = dp(88);
const CELL_PLACEHOLDER = dp(56);
/** The group's inset, and its corner: the panel's 24 less its 12 of padding, so the two stay concentric. */
const GROUP_PADDING = spacing.sm;
const GROUP_RADIUS = radii.lg - spacing.sm;
const FADE_VALUE = FadeIn.duration(motion.valueFadeMs);

/**
 * A titled group of the check, the way iOS settings group their rows: the name in small semibold over a
 * white card on the grey panel. `list` lines its rows one under another with a hairline between them;
 * `grid` holds a `CheckGrid`.
 */
export function CheckSection({ children, title, variant = 'list' }: {
  readonly children: ReactNode;
  readonly title: string;
  readonly variant?: 'list' | 'grid';
}) {
  const rows = Children.toArray(children);
  return (
    <View style={styles.section}>
      <FitText accessibilityRole="header" maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.sectionTitle}>{title}</FitText>
      <View style={[styles.group, variant === 'grid' && styles.groupGrid]}>
        {variant === 'grid' ? children : rows.map((row, index) => (
          <Fragment key={index}>
            {index === 0 ? null : <View style={styles.divider} />}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/**
 * One line of a list group: its 3D mark, its name, and its figure at the right on the same centre line.
 * A figure that lands replaces its placeholder in the same height with a short fade; nothing here moves
 * on its own, so the panel's folds own all movement.
 */
export function CheckRow({ row, reduceMotion }: { readonly row: SwapCheckRow; readonly reduceMotion: boolean }) {
  return (
    <View accessibilityLabel={describe(row)} accessible style={styles.row}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={row.icon} size={ICON} />
      </View>
      <FitText containerStyle={styles.labelBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.label}>{row.label}</FitText>
      {row.value === null ? (
        <SkeletonText align="right" key="pending" metrics={interfaceType.figureStrong} width={VALUE_PLACEHOLDER} />
      ) : (
        <Animated.View {...(reduceMotion ? {} : { entering: FADE_VALUE })} key="value" style={styles.valueBox}>
          <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.value, row.tone === 'down' && styles.down]}>
            {row.value}
          </FitText>
        </Animated.View>
      )}
    </View>
  );
}

/**
 * The token's figures two abreast, like a stock's key statistics: in each cell the mark, then the name
 * over its figure, two even columns with a hairline between the lines. Keyed by slot, so a figure
 * arriving shifts the ones after it in place instead of remounting every line.
 */
export function CheckGrid({ rows, reduceMotion }: { readonly rows: readonly SwapCheckRow[]; readonly reduceMotion: boolean }) {
  const pairs: SwapCheckRow[][] = [];
  for (let index = 0; index < rows.length; index += 2) pairs.push(rows.slice(index, index + 2));
  return (
    <View>
      {pairs.map((pair, line) => (
        <Fragment key={`line-${line}`}>
          {line === 0 ? null : <View style={styles.divider} />}
          <View style={styles.gridLine}>
            {pair.map((row, cell) => <CheckCell key={`cell-${cell}`} reduceMotion={reduceMotion} row={row} />)}
            {pair.length === 1 ? <View style={styles.cell} /> : null}
          </View>
        </Fragment>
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
        <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.cellLabel}>{row.label}</FitText>
        {row.value === null ? (
          <SkeletonText key="pending" metrics={typography.positionStatValue} width={CELL_PLACEHOLDER} />
        ) : (
          <Animated.View {...(reduceMotion ? {} : { entering: FADE_VALUE })} key="value">
            <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.cellValue, row.tone === 'down' && styles.down]}>
              {row.value}
            </FitText>
          </Animated.View>
        )}
      </View>
    </View>
  );
}

function describe(row: SwapCheckRow): string {
  return `${row.label}, ${row.value ?? 'Loading'}`;
}

const styles = StyleSheet.create({
  // The name 8 above its group, inset to the group's content so the two start on one edge.
  section: { gap: spacing.xs },
  // Semibold 13 in the secondary ink, 6.27:1 on the panel.
  sectionTitle: { ...typography.checkSection, paddingHorizontal: GROUP_PADDING, color: colors.textSecondary },
  // A white card on the grey panel, 12 in at the sides.
  group: {
    paddingHorizontal: GROUP_PADDING,
    borderRadius: GROUP_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  groupGrid: { paddingVertical: 0 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  // 44 tall: mark, name and figure on one centre line, 8 between the mark and the name.
  row: { minHeight: dp(44), flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // Regular 14 in the secondary ink (5.9:1 on white); it gives way before the figure does.
  label: { ...typography.bodyCompact, color: colors.textSecondary },
  labelBox: { flex: 1, minWidth: 0, alignSelf: 'center' },
  // Semibold 14 tabular in the primary ink (16.9:1 on white).
  value: { ...interfaceType.figureStrong, flexShrink: 0, textAlign: 'right', color: colors.textPrimary },
  // The figure keeps its width up to 60% of the line, then shrinks to fit, never cut.
  valueBox: { flexShrink: 1, minWidth: 0, maxWidth: '60%' },
  // Two even columns, 12 above and below each line, 16 between the columns.
  gridLine: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.sm },
  cell: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  cellText: { flex: 1, minWidth: 0, gap: dp(2) },
  // Medium 12 over semibold 15, the secondary ink (5.9:1) over the primary (16.9:1) on white.
  cellLabel: { ...typography.positionStatLabel, color: colors.textSecondary },
  cellValue: { ...typography.positionStatValue, color: colors.textPrimary },
  // The loss ink on white, 5.8:1; the sign says it too.
  down: { color: colors.negative },
});
