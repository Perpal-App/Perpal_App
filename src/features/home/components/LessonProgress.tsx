import { StyleSheet, Text, View } from 'react-native';
import { BoltIcon } from '@/assets/svg/game/BoltIcon';
import { colors, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const ICON = dp(18);

/**
 * The reader's lesson progress under the greeting: a bolt and `Progress: 40%`.
 *
 * Lessons are planned but not built, so the caller passes a placeholder for now. Wire `percent`
 * to the lesson store when it exists; the component only displays the number it is given.
 */
export function LessonProgress({ percent }: { readonly percent: number }) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <View accessibilityLabel={`Lesson progress, ${value} percent`} accessible style={styles.row}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <BoltIcon id="lesson-progress" size={ICON} />
      </View>
      <Text style={styles.label}>{`Progress: ${value}%`}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  label: { ...typography.progressLabel, color: colors.textSecondary },
});
