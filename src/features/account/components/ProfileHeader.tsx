import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { avatarForAddress } from '@/components/brand/catAvatars';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';

const AVATAR_SIZE = dp(96);
const AVATAR_RING = dp(5);
const AVATAR_BOX = AVATAR_SIZE + AVATAR_RING * 2;
const STAT_ICON = dp(32);
/** The edit pencil: a 3D object at its slot's size, with the touch made up to 48 around it. */
const EDIT_ICON = dp(28);
const EDIT_SLOT = dp(32);
const EDIT_HIT_SLOP = 8;

export type ProfileStats = {
  /** Lesson progress, 0 to 100. */
  readonly progress: number;
  /** Filled position lifecycles, open or closed; null until the count is available. */
  readonly trades: number | null;
  /** When the account was created; null when unknown. */
  readonly joinedAtMs: number | null;
};

/**
 * Profile's sheet. The screen behind it is the solid brand violet (`ProfileBackdrop`); the sheet
 * rises from the middle of the avatar and runs to the bottom of the screen, holding the name, the
 * stat card, and whatever the screen passes as `children`.
 *
 * The avatar straddles the sheet's top edge without a negative margin: its row carries a sheet-
 * coloured layer across its lower half, with the sheet's rounded top corners, and the sheet below
 * continues that colour flush. No wallet address is shown; the address only picks the avatar.
 */
export function ProfileHeader({
  address,
  children,
  name,
  onEditName,
  stats,
}: {
  readonly address: string | null;
  readonly children?: ReactNode;
  readonly name: string;
  /** Opens the name editor, from the point tapped; leave out to hide the pencil. */
  readonly onEditName?: ((x: number, y: number) => void) | undefined;
  readonly stats: ProfileStats;
}) {
  const Avatar = avatarForAddress(address);
  const gutter = useContentGutter();

  return (
    <View style={styles.root}>
      <View style={styles.avatarRow}>
        <View style={styles.sheetTop} />
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.avatar}
        >
          <Avatar size={AVATAR_SIZE} />
        </View>
      </View>
      <View style={styles.sheet}>
        <View style={[styles.identity, { paddingHorizontal: gutter }]}>
          {/* The name, centred, with the edit pencil beside it; a spacer of the pencil's width on the other
              side keeps the name on the centre line. A long name shrinks to fit, then ends in an ellipsis. */}
          <View style={styles.nameRow}>
            {onEditName === undefined ? null : <View style={styles.editSpacer} />}
            <FitText
              accessibilityRole="header"
              containerStyle={styles.nameBox}
              maxFontSizeMultiplier={textCap(1.15)}
              minScale={0.75}
              style={styles.name}
            >
              {name}
            </FitText>
            {onEditName === undefined ? null : (
              <PressableScale
                accessibilityHint="Changes the name shown on Profile and Home"
                accessibilityLabel="Edit name"
                accessibilityRole="button"
                hitSlop={EDIT_HIT_SLOP}
                onPress={(event) => onEditName(event.nativeEvent.pageX, event.nativeEvent.pageY)}
                pressedScale={0.88}
                style={styles.edit}
              >
                <Icon3D name="edit" size={EDIT_ICON} />
              </PressableScale>
            )}
          </View>
          <View style={styles.stats}>
            {/* Progress is held back for now; the card shows the trades and the join date. */}
            <StatCell
              icon={<Icon3D name="bag" size={STAT_ICON} />}
              label="Trades"
              value={stats.trades === null ? null : stats.trades.toLocaleString()}
            />
            <View style={styles.divider} />
            <StatCell
              icon={<Icon3D name="calendar" size={STAT_ICON} />}
              label="Joined"
              value={stats.joinedAtMs === null ? null : formatJoined(stats.joinedAtMs)}
            />
          </View>
        </View>
        {children}
      </View>
    </View>
  );
}

function StatCell({
  icon,
  label,
  value,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly value: string | null;
}) {
  return (
    <View accessibilityLabel={`${label}, ${value ?? 'unavailable'}`} accessible style={styles.cell}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.cellIcon}>
        {icon}
      </View>
      {/* The figure leads and the name sits under it, the way a game's stat row reads. One line each:
          a long figure (`Aug 2026`) or name shrinks to fit its column rather than wrapping. */}
      <FitText maxFontSizeMultiplier={textCap(1.3)} minScale={0.75} style={styles.cellValue}>
        {value ?? '–'}
      </FitText>
      <FitText maxFontSizeMultiplier={textCap(1.3)} minScale={0.8} style={styles.cellLabel}>{label}</FitText>
    </View>
  );
}

function formatJoined(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

const styles = StyleSheet.create({
  root: { flexGrow: 1, paddingTop: spacing.xxl },
  avatarRow: { alignItems: 'center' },
  // The sheet's rounded top, behind the lower half of the avatar.
  sheetTop: {
    position: 'absolute',
    top: AVATAR_BOX / 2,
    right: 0,
    bottom: 0,
    left: 0,
    borderTopLeftRadius: radii.panel,
    borderTopRightRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: colors.background,
  },
  avatar: {
    width: AVATAR_BOX,
    height: AVATAR_BOX,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: AVATAR_BOX / 2,
    borderWidth: AVATAR_RING,
    borderColor: colors.background,
    backgroundColor: colors.background,
  },
  sheet: {
    flexGrow: 1,
    gap: spacing.xl,
    backgroundColor: colors.background,
  },
  identity: {
    alignItems: 'center',
    gap: spacing.lg,
    paddingTop: spacing.xs,
  },
  nameRow: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  nameBox: { flexShrink: 1, alignSelf: 'center' },
  name: {
    ...typography.profileName,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  editSpacer: { width: EDIT_SLOT, flexShrink: 0 },
  edit: { width: EDIT_SLOT, height: EDIT_SLOT, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  // The stat card: one flat pastel violet face (no lip, no shadow), the Home banners' colour, equal columns
  // on the 8pt grid. Each column is one centred stack (icon, figure, name), every part
  // in a fixed slot, so the three icons, figures and names each share one line across the card. 16 above
  // and below the stacks, the same as the 16 between them and the rules.
  stats: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingVertical: spacing.md,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.statSoft.face,
  },
  // A rule between columns, the stacks' full height less 8 at each end, so it frames each column evenly
  // rather than cutting across one part of it.
  divider: {
    width: StyleSheet.hairlineWidth * 2,
    marginVertical: spacing.xs,
    borderRadius: 1,
    backgroundColor: light.statSoft.rule,
  },
  cell: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: dp(2),
    paddingHorizontal: spacing.xs,
  },
  // The icon's slot, its own size, centred; 8 under it before the figure (6 here, on the stack's 2).
  cellIcon: { width: STAT_ICON, height: STAT_ICON, alignItems: 'center', justifyContent: 'center', marginBottom: dp(6) },
  // The figure in the face's deep ink (9.8:1), the name in its body ink (6.1:1).
  cellValue: {
    ...typography.statValue,
    alignSelf: 'stretch',
    color: light.statSoft.ink,
    textAlign: 'center',
  },
  cellLabel: {
    ...typography.statLabel,
    color: light.statSoft.body,
    textAlign: 'center',
  },
});
