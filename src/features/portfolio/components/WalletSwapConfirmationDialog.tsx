import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { DetailRows, type DetailRow } from '@/features/portfolio/components/cardForm/DetailRows';
import { QuoteTimer } from '@/features/portfolio/components/QuoteTimer';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';

/** 40 logos in 72 tall sides: 16 above and below, on the 8 grid. */
const LOGO = 40;
const SIDE_HEIGHT = 72;
const SWAP_ICON = 24;
const ENTER = FadeIn.duration(motion.swapCheck.enterMs);

export type WalletSwapReviewStepProps = {
  readonly blocker: string | null;
  readonly estimatedEndingSol: string | null;
  /** When the reviewed quote expires; it is re-quoted automatically then. Null while preparing. */
  readonly expiresAtMs: number | null;
  readonly fee: string | null;
  readonly from: SwapToken;
  readonly loading?: boolean;
  readonly maxNotice?: string | null;
  readonly minimumReceive: string | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly persistentRent: string | null;
  readonly quoteTtlMs: number;
  readonly rate: string | null;
  readonly receive: string;
  /** The quote is being prepared again (it expired, or the review just opened). */
  readonly refreshing: boolean;
  readonly requiredSol: string | null;
  readonly slippage: string;
  readonly spend: string;
  readonly temporaryRent: string | null;
  readonly to: SwapToken;
};

/**
 * The swap review, in place of the swap form in the same card (no pop-up): the quote's countdown,
 * what goes and what comes back as the form's own two sides with the 3D swap mark between them, the
 * facts that decide it (rate, minimum received, slippage, fees and SOL after), and Back and Swap side
 * by side. Built on the 8 grid: 16 inside every surface, 8 between related blocks, 16 between groups.
 * A row appears when its value exists.
 */
export function WalletSwapReviewStep({
  blocker,
  estimatedEndingSol,
  expiresAtMs,
  fee,
  from,
  loading = false,
  maxNotice,
  minimumReceive,
  onCancel,
  onConfirm,
  persistentRent,
  quoteTtlMs,
  rate,
  receive,
  refreshing,
  requiredSol,
  slippage,
  spend,
  temporaryRent,
  to,
}: WalletSwapReviewStepProps) {
  const reduceMotion = useReducedMotion();
  const rows: DetailRow[] = [
    ...(rate === null ? [] : [{ label: 'Rate', value: rate }]),
    ...(minimumReceive === null ? [] : [{ label: 'Minimum received', value: minimumReceive }]),
    { label: 'Max slippage', value: slippage },
    ...(fee === null ? [] : [{ label: 'Network fee', value: fee }]),
    ...(persistentRent === null ? [] : [{ label: 'Token account rent', value: persistentRent }]),
    ...(temporaryRent === null ? [] : [{ label: 'Refundable rent', value: temporaryRent }]),
    ...(requiredSol === null ? [] : [{ label: 'SOL required', value: requiredSol }]),
    ...(estimatedEndingSol === null ? [] : [{ label: 'SOL after', value: estimatedEndingSol }]),
  ];
  return (
    <Animated.View {...(reduceMotion ? {} : { entering: ENTER })} style={styles.step}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={styles.headLabel}>Review swap</Text>
        {!loading && (refreshing || (expiresAtMs !== null && blocker === null)) ? (
          <QuoteTimer expiresAtMs={expiresAtMs} refreshing={refreshing} totalMs={quoteTtlMs} />
        ) : null}
      </View>
      <View accessible accessibilityLabel={`You pay ${spend}. You receive about ${receive}.`} style={styles.sides}>
        <Side label="You pay" token={from} value={spend} />
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.swapIcon}>
          <Icon3D name="swap" size={SWAP_ICON} />
        </View>
        <Side label="Estimated receive" token={to} value={receive} />
      </View>
      <View style={styles.facts}>
        <DetailRows rows={rows} />
        {temporaryRent === null ? null : (
          <Text style={styles.rentNote}>Temporary SOL account rent returns when the swap closes the account.</Text>
        )}
      </View>
      {maxNotice === null || maxNotice === undefined ? null : (
        <View accessible accessibilityRole="alert" style={styles.notice}>
          <Text selectable style={styles.noticeText}>{maxNotice}</Text>
        </View>
      )}
      <View style={styles.actions}>
        <ChunkyButton disabled={loading} label="Back" onPress={onCancel} style={styles.action} variant="neutral" />
        <ChunkyButton
          disabled={blocker !== null}
          label={blocker ?? 'Swap'}
          loading={loading}
          onPress={onConfirm}
          style={styles.action}
        />
      </View>
    </Animated.View>
  );
}

function Side({ label, token, value }: { readonly label: string; readonly token: SwapToken; readonly value: string }) {
  return (
    <View style={styles.side}>
      <View style={styles.sideText}>
        <Text style={styles.sideLabel}>{label}</Text>
        <Text selectable style={styles.sideValue}>{value}</Text>
      </View>
      <TokenLogo size={LOGO} url={token.imageUrl} />
    </View>
  );
}

const styles = StyleSheet.create({
  step: { gap: spacing.md },
  head: { minHeight: spacing.xxl, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  // 7.36:1 on the card.
  headLabel: { ...typography.fieldLabel, color: colors.textSecondary },
  sides: { gap: spacing.xs },
  side: {
    minHeight: SIDE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  sideText: { flex: 1, minWidth: 0, gap: spacing.xxs },
  // 6.27:1 on the panel.
  sideLabel: { ...typography.caption, color: colors.textSecondary },
  // 13.51:1 on the panel.
  sideValue: { ...typography.cardHeading, color: colors.textPrimary, fontVariant: ['tabular-nums'], includeFontPadding: false },
  swapIcon: { alignSelf: 'center' },
  // The facts on the same grey, 16 in, the inner 24 corner.
  facts: {
    padding: spacing.md,
    gap: spacing.sm,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  rentNote: { ...typography.caption, color: colors.textSecondary },
  notice: {
    padding: spacing.md,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: light.filterTone.gold.fill,
  },
  // 4.98:1 on the gold fill.
  noticeText: { ...typography.bodyCompact, color: light.filterTone.gold.ink },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingTop: spacing.xs },
  action: { flexGrow: 1, flexBasis: 112 },
});
