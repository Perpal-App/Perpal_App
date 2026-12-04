import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { avatarForAddress } from '@/components/brand/catAvatars';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

const AVATAR_SIZE = 96;
const AVATAR_RING = 5;
const AVATAR_BOX = AVATAR_SIZE + AVATAR_RING * 2;
const STAT_ICON = 32;

export type ProfileStats = {
  /** Lesson progress, 0 to 100. */
  readonly progress: number;
  /** Open positions on the trading account; null while it is loading or unavailable. */
  readonly openTrades: number | null;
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
  stats,
}: {
  readonly address: string | null;
  readonly children?: ReactNode;
  readonly name: string;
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
          <Text accessibilityRole="header" style={styles.name}>{name}</Text>
          <View style={styles.stats}>
            <StatCell
              icon={<Icon3D name="bolt" size={STAT_ICON} />}
              label="Progress"
              value={`${stats.progress}%`}
            />
            <View style={styles.divider} />
            <StatCell
              icon={<Icon3D name="bag" size={STAT_ICON} />}
              label="Trades"
              value={stats.openTrades === null ? null : String(stats.openTrades)}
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
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {icon}
      </View>
      <Text style={styles.cellLabel}>{label}</Text>
      <Text style={styles.cellValue}>{value ?? '–'}</Text>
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
    gap: spacing.lg,
    backgroundColor: colors.background,
  },
  identity: {
    alignItems: 'center',
    gap: spacing.md,
    paddingTop: spacing.sm,
  },
  name: {
    ...typography.profileName,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  // Three equal columns; icon, label, and value share one centre line in each. Labels wrap
  // rather than truncate at large text sizes.
  stats: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingVertical: spacing.lg,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.statCard,
  },
  divider: {
    width: StyleSheet.hairlineWidth * 2,
    marginVertical: spacing.xxs,
    backgroundColor: light.statDivider,
  },
  cell: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  cellLabel: {
    ...typography.statLabel,
    marginTop: spacing.xs,
    color: light.statLabel,
    textAlign: 'center',
  },
  cellValue: {
    ...typography.statValue,
    marginTop: spacing.xxs,
    color: light.textOnSolid,
    textAlign: 'center',
  },
});
