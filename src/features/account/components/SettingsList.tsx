import { Children, Fragment, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { Toggle } from '@/components/ui/Toggle';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { colors, layout, light, neutral, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

/**
 * Width reserved for the glyph.
 *
 * The 34pt gradient tile is gone. Three saturated violet squares down one panel were the loudest thing
 * on the screen, and they were competing with each other rather than with anything worth looking at —
 * a settings row's subject is its label and its value, and the mark is there to let the eye find the
 * row, not to decorate it.
 *
 * The slot is narrower than the tile was, so the label and the separator inset both move left with it
 * — a bare 22pt glyph floating in the middle of a 34pt box reads as a mark that lost its container.
 */
/** The row's leading icon. The slot is the icon's own size, so nothing pads or shrinks it. */
const ROW_ICON = dp(32);
const GLYPH_SLOT = ROW_ICON;


/**
 * Ceiling on the OS text size for a row's headline.
 *
 * The row still scales with the reader's setting, but the label no longer shrinks to absorb overflow,
 * so an uncapped multiplier would put the cropping back — at 2x the label alone is wider than the
 * space between the glyph and the right edge, and being unshrinkable it would push the value out of the
 * row entirely rather than losing a few characters. Capped, the pair always has somewhere to go.
 *
 * Exported because an `accessory` has to scale on the same ceiling. A capped label beside an uncapped
 * value is worse than either extreme: the label holds still while the value grows, and since the
 * value is the side that yields, it shrinks itself away to make room for text that is not moving.
 */
export const SETTINGS_ROW_TEXT_SCALE = 1.25;

export type SettingsTone = 'accent' | 'negative';


/**
 * A grouped run of settings rows: the app's raised card, a sentence-case name above it, and hairline
 * separators between rows.
 *
 * The group owns the separators rather than each row declaring one, which is what keeps them
 * correct when a row is conditional — a row that renders as `null` is dropped by
 * `Children.toArray` before the separators are placed, so a hidden row never leaves a rule behind
 * or doubles one up. It also means the last row never carries a hairline against the surface's
 * own bottom edge.
 */
export function SettingsGroup({
  children,
  title,
}: {
  readonly children: ReactNode;
  readonly title: string;
}) {
  const rows = Children.toArray(children);

  return (
    <View>
      <Text accessibilityRole="header" style={styles.groupTitle}>{title}</Text>
      <View style={styles.group}>
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index === 0 ? null : <View style={styles.separator} />}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/**
 * One settings row: a glyph, a label, and one thing on the right.
 *
 * Every row is a single line now. The second line under the label is gone, and with it the only
 * thing it ever carried — a wallet address. A grouped list is read by running down the left edge and
 * glancing right, and a row that grows a second line breaks that scan twice: once by making itself
 * taller than its neighbours, and again by putting its value somewhere the eye is not looking.
 *
 * The right slot holds `accessory` if given, otherwise `value`. One or the other, never both: the
 * space beside a label is a single budget, and two things sharing it means each gets half of an
 * amount that was already the tight part of the row.
 *
 * Without `onPress` the row takes no touches, so a value that cannot be
 * acted on never looks like it can.
 */
export function SettingsRow({
  accessibilityHint,
  accessibilityLabel,
  accessory,
  icon,
  label,
  loading = false,
  onPress = null,
  tone = 'default',
  value,
}: {
  readonly accessibilityHint?: string;
  /** Defaults to the visible label. Set it where the label alone would not orient a listener. */
  readonly accessibilityLabel?: string;
  /**
   * A node in the right slot, for a value that is more than text — an address with its copy
   * control, or a skeleton standing in for one. Displaces `value`.
   *
   * It has to shrink. The label does not, so whatever goes here is the side that absorbs a narrow
   * screen, and a node that holds its intrinsic width would push the label out of the row.
   */
  readonly accessory?: ReactNode;
  readonly icon: 'info' | 'mail' | 'retry' | 'signOut' | 'x';
  readonly label: string;
  readonly loading?: boolean;
  readonly onPress?: (() => void) | null;
  readonly tone?: 'default' | 'destructive';
  readonly value?: string;
}) {
  const content = (
    <>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={styles.glyph}
      >
        <Icon3D name={icon} size={ROW_ICON} />
      </View>
      <View style={styles.headline}>
        <FitText
          containerStyle={styles.labelBox}
          maxFontSizeMultiplier={textCap(SETTINGS_ROW_TEXT_SCALE)}
          minScale={0.8}
          style={[styles.label, tone === 'destructive' && styles.destructive]}
        >
          {label}
        </FitText>
        {accessory ?? (value === undefined ? null : (
          <Text
            maxFontSizeMultiplier={textCap(SETTINGS_ROW_TEXT_SCALE)}
            numberOfLines={1}
            style={styles.value}
          >
            {value}
          </Text>
        ))}
        {loading ? (
          <ActivityIndicator
            color={tone === 'destructive' ? colors.negative : colors.accent}
            size="small"
          />
        ) : null}
      </View>
    </>
  );

  if (onPress === null) {
    return <View style={styles.row}>{content}</View>;
  }

  return (
    <PressableScale
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: loading }}
      disabled={loading}
      onPress={onPress}
      // Barely any travel. A full-width row scaling by the app's usual 4% moves its edges several
      // points against the group's own edge, which reads as the surface flexing.
      pressedScale={0.99}
      style={styles.row}
    >
      {content}
    </PressableScale>
  );
}

/**
 * The full row is a single switch target, including its label: the app's own iOS-style `Toggle` at the
 * row's end. A finger on the row stretches the thumb, as holding a UIKit switch does; the tap flips it.
 */
export function SettingsToggleRow({ hint, icon, label, onChange, value }: {
  readonly hint: string;
  readonly icon: Icon3DName;
  readonly label: string;
  readonly onChange: ((value: boolean) => void) | null;
  readonly value: boolean;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={label}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled: !onChange }}
      disabled={!onChange}
      onPress={() => onChange?.(!value)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[styles.row, styles.toggleRow]}
      unstable_pressDelay={0}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.glyph}>
        <Icon3D name={icon} size={ROW_ICON} />
      </View>
      <Text maxFontSizeMultiplier={textCap(SETTINGS_ROW_TEXT_SCALE)} style={[styles.label, styles.toggleLabel]}>
        {label}
      </Text>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
        <Toggle disabled={!onChange} pressed={pressed} value={value} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The group's name in sentence case, small and secondary, 8 over its card.
  groupTitle: {
    ...typography.label,
    marginBottom: spacing.xs,
    paddingHorizontal: spacing.xxs,
    color: colors.textSecondary,
  },
  // One surface for the whole group, clipped so the first and last rows take its corners. The rows
  // themselves carry no fill, which is what lets the separators between them read as rules on one
  // panel rather than as gaps between several.
  // Flat: one white face on the page, no edge, no lip, no shadow, the 24 corner.
  group: { overflow: 'hidden', borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  // 56 high on the 8pt grid: 16 in, the 32 object, 16 to the label.
  row: {
    minHeight: dp(56),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  toggleRow: { minHeight: Math.max(layout.minTouchTarget, dp(56)) },
  toggleLabel: { flex: 1, minWidth: 0 },
  glyph: {
    width: GLYPH_SLOT,
    flexShrink: 0,
    alignItems: 'center',
  },
  // One view, where there used to be two. The outer `body` existed only to stack a headline above a
  // subtitle, and with the subtitle gone it was a column wrapping a single row — a level of nesting
  // per row, on every row, holding nothing.
  //
  // `minWidth: 0` is what lets the accessory inside actually shrink. A flex item defaults to a minimum
  // of its content's width, so without this the row would size itself to the full address and hand the
  // overflow to the screen rather than to the ellipsis.
  headline: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  // Grows to fill when the row carries nothing on the right, so a lone label still pushes the value
  // to the edge. Does not shrink, which is the more important half: the label had `flex: 1` and the
  // value `flexShrink: 0`, so whenever the two together overran the row the label absorbed the whole
  // deficit and "Email support" came out as "Email supp…". The row's own name is the last thing on it
  // that should be sacrificed for space, and now that the address sits beside it rather than under it
  // that rule is doing real work on every wallet row.
  //
  // `rowLabel` — Medium 15, the role added for exactly this. It has been Regular 14 (lighter than the
  // address it shares the row with, so the value outweighed its own heading) and then SemiBold 14
  // (heavier than everything, so the whole column shouted). Medium 15 is the one that reads as a list:
  // lighter than SemiBold, larger than either, and still a step above the value beside it.
  //
  // Never wider than the row, though: a label that alone overruns it (a narrow phone at the largest text
  // size) shrinks a little to fit (`FitText`) rather than pushing past the edge.
  labelBox: {
    flexGrow: 1,
    flexShrink: 0,
    maxWidth: '100%',
    alignSelf: 'center',
  },
  label: {
    ...typography.rowLabel,
    color: colors.textPrimary,
  },
  // `caption`, a step under the label rather than level with it.
  //
  // At `bodyCompact` the muted value was set at the label's own size and weight, so a 20-character
  // string like perpal.app@gmail.com claimed as much of the row as the thing it was qualifying —
  // measured against the bundled Poppins, 147pt of a 210pt budget on a 360pt screen. 12pt returns
  // about 18pt of that and restores the hierarchy the two should have had.
  //
  // `flexShrink: 1` makes it the side that gives way. On a narrow device the value ellipsises instead
  // of the label, which is the right trade — the row's accessibility label still carries it in full.
  // An `accessory` shrinks the same way, by its own styles rather than these.
  value: {
    ...typography.caption,
    flexShrink: 1,
    minWidth: 0,
    color: colors.textMuted,
    textAlign: 'right',
  },
  destructive: { color: colors.negative },
  // Inset past the glyph so it starts under the label, which is where iOS breaks a settings list: a
  // rule running the full width would cut the icons off from their own rows. Derived from the slot, so
  // it followed the tile's removal on its own.
  separator: {
    marginLeft: spacing.md + GLYPH_SLOT + spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: neutral[5],
  },
});
