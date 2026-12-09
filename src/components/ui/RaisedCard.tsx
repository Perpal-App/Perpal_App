import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** The card's lip, as on the position card and the raised buttons. */
const LIP = dp(4);
const ICON = dp(28);

/**
 * The app's card: a solid white face with a grey edge and a deeper lip along its foot (the raised
 * buttons' material, Duolingo's bottom edge), on the grey page with no shadow. 16 in by default, on the
 * 8pt grid. Given a `title`, it opens with a header row: the section's 3D object, its name, and an
 * optional control at the right (a link, a badge).
 */
export function RaisedCard({ accessory, children, icon, padded = true, style, title }: {
  readonly accessory?: ReactNode;
  readonly children: ReactNode;
  readonly icon?: Icon3DName;
  /** Off for a card whose content runs to its edges (a news image). */
  readonly padded?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly title?: string;
}) {
  return (
    <View style={[styles.card, padded && styles.padded, style]}>
      {title === undefined ? null : (
        <View style={styles.header}>
          {icon === undefined ? null : (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Icon3D name={icon} size={ICON} />
            </View>
          )}
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {accessory}
        </View>
      )}
      {children}
    </View>
  );
}

/** The raised card's face, edge and lip, for a card built by hand (one whose content runs to its edges). */
export const raisedCardSurface = {
  borderWidth: 1,
  borderBottomWidth: LIP,
  borderColor: light.button.neutral.lip,
  borderRadius: radii.lg,
  borderCurve: 'continuous',
  backgroundColor: light.sheet,
} as const;

const styles = StyleSheet.create({
  card: { ...raisedCardSurface, gap: spacing.md },
  padded: { padding: spacing.md },
  // The 3D object, then the name taking the room, then the control: one 32pt line.
  header: { minHeight: spacing.xxl, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // Poppins SemiBold 16, the ticket's option names, 16.9:1 on white.
  title: { ...typography.optionTitle, flex: 1, minWidth: 0, color: colors.textPrimary },
});
