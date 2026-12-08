import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { PressableScale } from '@/components/ui/PressableScale';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const MARK = dp(56);

/**
 * A list, filter, or search with nothing to show, centred in the space it was given: the filter's
 * own 3D mark, one line saying what is missing, a hint only when it says how to fill it, and the one
 * way out. Give it `flexGrow: 1` room (the list's empty slot) and it centres both ways, lifted a
 * little so it sits optically centred rather than low.
 */
export function EmptyResult({
  action,
  hint,
  icon,
  style,
  title,
}: {
  readonly action?: { readonly label: string; readonly onPress: () => void };
  /** How to fill it ("Long-press a market to add it"), never a restatement of the title. */
  readonly hint?: string;
  readonly icon: Icon3DName;
  /** A list's empty slot passes its own style; it is merged onto the root. */
  readonly style?: StyleProp<ViewStyle>;
  readonly title: string;
}) {
  return (
    <View style={[styles.root, style]}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={icon} size={MARK} />
      </View>
      <View accessibilityLiveRegion="polite" style={styles.copy}>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {hint === undefined ? null : <Text style={styles.hint}>{hint}</Text>}
      </View>
      {action === undefined ? null : (
        <PressableScale accessibilityRole="button" onPress={action.onPress} style={styles.action}>
          <Text style={styles.actionText}>{action.label}</Text>
        </PressableScale>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxl * 2,
  },
  copy: { alignItems: 'center', gap: spacing.xxs, maxWidth: dp(280) },
  // 14.62:1 on the page.
  title: { ...typography.rowLabel, textAlign: 'center', color: colors.textPrimary },
  // 6.78:1 on the page.
  hint: { ...typography.bodyCompact, textAlign: 'center', color: colors.textSecondary },
  // The filter chips' white pill, so the way out reads as one more control in the same set.
  action: {
    minHeight: dp(40),
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: light.sheet,
  },
  // 16.93:1 on white.
  actionText: { ...typography.label, color: colors.textPrimary },
});
