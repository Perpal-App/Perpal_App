import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { OBJECT3D_OPTICAL_LIFT } from '@/assets/svg/icons3d/Object3D';
import { FitText } from '@/components/ui/FitText';
import { dp, textCap } from '@/theme/density';
import { light, radii, spacing, typography } from '@/theme/tokens';

/** The coins beside a stat's two lines: a little taller than both, so the object leads the key. */
const STAT_ICON = dp(40);

/**
 * `violet`, `green` and `grey` are the raised buttons' solid faces (the lobby's stake and prize facts).
 * `refund`, `gain` and `loss` are the soft keys a result uses for its payout, one family so a win, a loss
 * and a refund differ only in hue: the 3D object's tint over white on a deeper lip, in a deep ink
 * (`filterKey`: violet 6.4:1, green 5.4:1, red 5.4:1 on the fill).
 */
export type StatTone = 'violet' | 'green' | 'grey' | 'refund' | 'gain' | 'loss';

const SOFT = { refund: 'violet', gain: 'green', loss: 'red' } as const;

/** A tone's face, lip and lettering. */
export function statTone(tone: StatTone): { readonly face: string; readonly lip: string; readonly label: string } {
  if (tone === 'refund' || tone === 'gain' || tone === 'loss') {
    const key = light.filterKey[SOFT[tone]];
    return { face: key.fill, lip: key.lip, label: key.ink };
  }
  return light.button[tone];
}

/**
 * One Arena stat as a game's key: a solid face on its own lip in a deeper step of the same hue, a 3D object,
 * then the label over the figure in the gamified Poppins stat roles. Violet is a stake (white 5.30:1), green a
 * prize (white 4.70:1), grey a neutral figure (14.8:1); a result's payout uses the soft keys (see `StatTone`). `children` sits at the key's
 * right end (a second figure, or a loader while the figure is pending). Read as one element.
 */
export function StatKey({ accessibilityLabel, children, icon, label, style, tone, value }: {
  readonly accessibilityLabel?: string;
  readonly children?: ReactNode;
  readonly icon: Icon3DName;
  readonly label: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly tone: StatTone;
  readonly value: string;
}) {
  const colour = statTone(tone);
  return (
    <View accessibilityLabel={accessibilityLabel ?? `${label}, ${value}`} accessible
      style={[styles.lip, { backgroundColor: colour.lip }, style]}>
      <View style={[styles.face, { backgroundColor: colour.face }]}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.icon}>
          <Icon3D grounded name={icon} size={STAT_ICON} />
        </View>
        <View style={styles.copy}>
          <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={[styles.label, { color: colour.label }]}>
            {label}
          </Text>
          <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} selectable style={[styles.value, { color: colour.label }]}>
            {value}
          </FitText>
        </View>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // 4 deep like the buttons, 16 corners (the card's 24 less 8).
  lip: { minWidth: 0, paddingBottom: dp(4), borderRadius: radii.md, borderCurve: 'continuous' },
  face: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, padding: spacing.sm,
    borderRadius: radii.md, borderCurve: 'continuous',
  },
  // The object lifted by the 3D objects' optical offset so it shares the two lines' centre.
  icon: { flexShrink: 0, transform: [{ translateY: -STAT_ICON * OBJECT3D_OPTICAL_LIFT }] },
  copy: { flex: 1, minWidth: 0, gap: dp(2) },
  label: typography.statLabel,
  value: typography.statValue,
});
