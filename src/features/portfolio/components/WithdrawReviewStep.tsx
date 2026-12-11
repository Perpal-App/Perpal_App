import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { ACTION_CARD_INNER_RADIUS, useActionCardLock } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { PressableScale } from '@/components/ui/PressableScale';
import { DetailRows, type DetailRow } from '@/features/portfolio/components/cardForm/DetailRows';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

export type WithdrawReviewRow = DetailRow;

const BACK_SIZE = dp(40);
/** The token's logo, the hero of the review, with the task's 3D mark as a badge on its corner. */
const LOGO_SIZE = dp(56);
const BADGE_SIZE = dp(28);
const BADGE_ICON = dp(18);
/** The task's mark on its own when the token has no logo from the metadata read. */
const ICON_ONLY_SIZE = dp(48);

/**
 * The last step before money moves, shown where the form was: what leaves, where it goes, what it
 * costs, and one button, read top to bottom once.
 *
 * - The hero is centred: the token's own logo (from the token metadata read, never bundled) with the
 *   task's 3D mark as a badge on its lower right, the exact token amount, which is what is signed,
 *   and a fiat estimate under it when there is a price.
 * - The facts sit on one grey surface (24 in the card's 40): the full destination first, because a
 *   shortened address is what address poisoning imitates, then one row per cost, ending in a Total
 *   set apart by a rule.
 * - One button, in the app's primary colour, with its verb ("Send"), or the reason it cannot go yet.
 *
 * Inside an `ActionCard` it shows only the back arrow (cards have no titles) and keeps the card from
 * being dragged or tapped away while signing; elsewhere it draws the title beside the arrow.
 */
export function WithdrawReviewStep({
  advisory,
  blocker = null,
  confirmLabel,
  confirming,
  headline,
  icon,
  logoUrl = null,
  note = null,
  onBack,
  onConfirm,
  recipient = null,
  rows,
  subline = null,
  title,
}: {
  readonly advisory?: ReactNode;
  readonly blocker?: string | null;
  /** The action's verb: "Send", "Deposit". */
  readonly confirmLabel: string;
  readonly confirming: boolean;
  /** The amount, set large. Pass it already formatted with its symbol. */
  readonly headline: string;
  /** The task's 3D mark: a badge on the token's logo. */
  readonly icon?: Icon3DName | undefined;
  /** The token's logo from the metadata read; null when there is none. */
  readonly logoUrl?: string | null;
  /** Only for a fact that cannot be a row and changes what happens next. */
  readonly note?: string | null;
  /** Returns to the form with the entered amount and destination intact. */
  readonly onBack: () => void;
  readonly onConfirm: () => void;
  /** The full destination address, when there is one to check. */
  readonly recipient?: string | null;
  readonly rows: readonly WithdrawReviewRow[];
  /** A fiat estimate of the amount, already formatted. */
  readonly subline?: string | null;
  readonly title: string;
}) {
  // Locked while signing: the plan is being submitted, and a way back would be a promise this cannot
  // keep, so neither the arrow nor closing the card does anything until it settles.
  const inCard = useActionCardLock(confirming);
  const hasFacts = recipient !== null || rows.length > 0;

  return (
    <View accessibilityLabel={title} accessibilityRole="summary" style={styles.step}>
      {inCard ? null : (
        <View style={styles.header}>
          <BackButton disabled={confirming} onPress={onBack} />
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        </View>
      )}

      <View style={styles.hero}>
        {/* In a card the arrow shares the hero's first line, centred on the logo, rather than taking
            a line of its own above it. */}
        {inCard ? (
          <View style={styles.backInHero}>
            <BackButton disabled={confirming} onPress={onBack} />
          </View>
        ) : null}
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {logoUrl !== null ? (
            <View style={styles.logo}>
              <TokenLogo size={LOGO_SIZE} url={logoUrl} />
              {icon === undefined ? null : (
                <View style={styles.badge}>
                  <Icon3D name={icon} size={BADGE_ICON} />
                </View>
              )}
            </View>
          ) : icon === undefined ? null : (
            <Icon3D name={icon} size={ICON_ONLY_SIZE} />
          )}
        </View>
        <Text selectable style={styles.headline}>{headline}</Text>
        {subline === null ? null : <Text style={styles.subline}>{subline}</Text>}
      </View>

      {hasFacts ? (
        <View style={styles.facts}>
          {recipient === null ? null : (
            <View style={[styles.recipient, rows.length > 0 && styles.recipientRule]}>
              <Text style={styles.factLabel}>To</Text>
              {/* In groups of four, as card and account numbers are shown, so it wraps between
                  groups and can be checked a group at a time. Screen readers get it whole. */}
              <Text accessibilityLabel={recipient} style={styles.address}>{groupAddress(recipient)}</Text>
            </View>
          )}
          {rows.length === 0 ? null : <DetailRows rows={rows} />}
        </View>
      ) : null}

      {advisory}

      <View style={styles.foot}>
        {note === null ? null : <Text style={styles.note}>{note}</Text>}
        <ChunkyButton
          disabled={blocker !== null}
          label={blocker ?? confirmLabel}
          loading={confirming}
          onPress={onConfirm}
          style={blocker !== null && !confirming ? styles.blockedAction : undefined}
          variant={blocker !== null && !confirming ? 'neutral' : 'primary'}
        />
      </View>
    </View>
  );
}

function BackButton({ disabled, onPress }: { readonly disabled: boolean; readonly onPress: () => void }) {
  return (
    <PressableScale
      accessibilityLabel="Back"
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={[styles.back, disabled && styles.backLocked]}
    >
      <Svg height={dp(18)} viewBox="0 0 24 24" width={dp(18)}>
        <Path d="M14.5 5 7.5 12l7 7" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} />
      </Svg>
    </PressableScale>
  );
}

/** "4Rcqa8oz…" as "4Rcq a8oz …": groups of four, wrapping only between groups. */
function groupAddress(address: string): string {
  return address.match(/.{1,4}/gu)?.join(' ') ?? address;
}

const styles = StyleSheet.create({
  step: { gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  back: {
    width: BACK_SIZE,
    height: BACK_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  backLocked: { opacity: 0.4 },
  title: { ...typography.cardHeading, flexShrink: 1, color: colors.textPrimary, includeFontPadding: false },
  // Centred on the card's axis, so logo, amount, and estimate read as one figure.
  hero: { alignItems: 'center', gap: spacing.xxs, paddingBottom: spacing.xs },
  // Level with the logo's centre: (56 − 40) / 2 down from the hero's top.
  backInHero: { position: 'absolute', top: (LOGO_SIZE - BACK_SIZE) / 2, left: 0 },
  logo: { width: LOGO_SIZE, height: LOGO_SIZE, marginBottom: spacing.xs },
  // On the logo's lower right, ringed in the card colour so it reads as sitting on the logo.
  badge: {
    position: 'absolute',
    right: -spacing.xxs,
    bottom: -spacing.xxs,
    width: BADGE_SIZE,
    height: BADGE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BADGE_SIZE / 2,
    borderWidth: 2,
    borderColor: colors.surface,
    backgroundColor: light.sheet,
  },
  // The entry figure's own role, so the amount reads the same in the form and here. 16.86:1.
  headline: {
    ...typography.amountEntry,
    textAlign: 'center',
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  // 7.36:1 on the card.
  subline: { ...typography.label, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  facts: {
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  recipient: { gap: spacing.xxs },
  recipientRule: {
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderStrong,
  },
  // 6.26:1 on the surface.
  factLabel: { ...typography.fieldLabel, color: colors.textSecondary },
  // The primary ink, a step heavier, tabular: 13.51:1 on the surface.
  address: {
    ...typography.label,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
    letterSpacing: dp(0.3),
  },
  foot: { gap: spacing.sm, paddingTop: spacing.xs },
  note: { ...typography.caption, textAlign: 'center', color: colors.textSecondary },
  blockedAction: { opacity: 1 },
});
