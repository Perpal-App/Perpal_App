import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { EyeIcon } from '@/assets/svg/EyeIcon';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { ConcealedValue } from '@/components/ui/ConcealedValue';
import { PressableScale } from '@/components/ui/PressableScale';
import {
  amountTone,
  money,
  percent,
  signedMoney,
  totalFunds,
  tradingEquity,
  unrealizedPnl,
  unrealizedRate,
  walletFunds,
  walletLabel,
} from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import type { PacificaPortfolioSnapshot } from '@/integrations/perps/pacifica/pacificaPortfolio';
import { colors, interfaceType, layout, radii, spacing, typography } from '@/theme/tokens';

/** Invisible box around the eye. With `hitSlop` on top it clears the 48pt minimum target. */
const REVEAL_SIZE = 34;

/**
 * What the account is worth.
 *
 * Total assets lead, with the main wallet balance and current trading figures underneath.
 */
export function AccountOverviewCard({
  balances,
  portfolio,
  walletAction,
}: {
  readonly balances: WalletBalances | null;
  readonly portfolio: PacificaPortfolioSnapshot | null;
  readonly walletAction: { readonly label: string; readonly onPress: () => void } | null;
}) {
  // Session-scoped on purpose: this exists for the moment someone is standing behind you, not as a
  // setting. Persisting it belongs in AppPreferences, and would need to be a deliberate choice
  // rather than a side effect of one tap.
  const [hidden, setHidden] = useState(false);

  const mainWallet = balances?.mainWallet ?? null;
  const totalDisplay = money(totalFunds(balances, portfolio));
  const pnl = unrealizedPnl(portfolio);
  const pnlRate = unrealizedRate(portfolio, pnl);

  if (walletAction !== null) {
    return (
      <PressableScale
        accessibilityRole="button"
        onPress={walletAction.onPress}
        style={styles.activate}
      >
        <Text style={styles.activateLabel}>{walletAction.label}</Text>
      </PressableScale>
    );
  }

  return (
    <View style={styles.block}>
      <View style={styles.heroRow}>
        <View style={styles.heroCopy}>
          {/* The rate rides the label rather than sitting under the figure. Below it, the move's
              amount was a second currency figure directly beneath the first and read as a
              competing balance — at rest, when both were zero, as a duplicate of it. Up here it
              qualifies the heading, which is what a rate does. */}
          <View style={styles.labelRow}>
            <Text style={styles.label}>Total balance</Text>
            <Rate hidden={hidden} value={pnlRate} />
          </View>

          {totalDisplay === null ? (
            <View style={styles.heroPending}>
              <SkeletonText role="display" width={196} />
            </View>
          ) : (
            <ConcealedValue
              accessibilityLiveRegion="polite"
              hidden={hidden}
              style={styles.hero}
              value={totalDisplay}
            />
          )}
        </View>

        {/* No disc behind it. A control that only ever does one reversible thing does not need a
            frame to be found, and the frame was the same glass as the two discs in the header
            above — which made a minor toggle look like a third piece of primary chrome. The
            target it needs is bought with padding and hit slop instead. */}
        <PressableScale
          accessibilityHint="Hides every balance on this screen until tapped again"
          accessibilityLabel={hidden ? 'Show balances' : 'Hide balances'}
          accessibilityRole="button"
          accessibilityState={{ checked: hidden }}
          hitSlop={12}
          onPress={() => setHidden((value) => !value)}
          style={styles.reveal}
        >
          <EyeIcon hidden={hidden} />
        </PressableScale>
      </View>

      <View style={styles.parts}>
        <Part
          hidden={hidden}
          label={walletLabel('Available funds', mainWallet)}
          value={money(walletFunds(mainWallet))}
        />
        <Part
          hidden={hidden}
          label="Trading equity"
          value={money(tradingEquity(portfolio))}
        />
        <Part
          label="Active trades"
          value={portfolio === null ? null : String(portfolio.positions.length)}
        />
        <Part
          hidden={hidden}
          label="PnL"
          tone={amountTone(pnl)}
          value={signedMoney(pnl)}
        />
      </View>
    </View>
  );
}

/**
 * The unrealized move as a rate, in a tinted pill beside the heading.
 *
 * A rate needs a base to be a rate, so it is dropped rather than faked when the account has no
 * deposited balance to measure against — a percentage off zero is either infinity or a lie.
 *
 * Concealed in place rather than unmounted. Removing it did conceal the rate, but it also collapsed
 * the label row on the same tap that faded the figure below, so the one element that vanished was
 * the one right next to the thing being smoothly animated. Keeping the footprint and masking the
 * number conceals just as much — the tint drops to neutral, so direction does not leak either.
 */
function Rate({ hidden, value }: { readonly hidden: boolean; readonly value: number | null }) {
  if (value === null) return null;

  const flat = value === 0;
  const down = value < 0;

  return (
    <View style={styles.pill}>
      {/* The tint is a layer, not opacity on the pill: dimming the container would take the
          percentage down with it and leave the text unreadable. Switched rather than cross-faded —
          at 0.18 alpha the step between two hues is below the threshold where a fade would read. */}
      <View
        style={[
          StyleSheet.absoluteFill,
          styles.pillTint,
          {
            backgroundColor: hidden || flat
              ? colors.border
              : down
                ? colors.negative
                : colors.positive,
          },
        ]}
      />
      <ConcealedValue
        hidden={hidden}
        maskStyle={styles.pillText}
        style={[styles.pillText, flat ? null : down ? styles.negative : styles.positive]}
        value={percent(value)}
      />
    </View>
  );
}

/** A balance or trading figure. */
function Part({
  hidden = false,
  label,
  tone = 'plain',
  value,
}: {
  readonly hidden?: boolean;
  readonly label: string;
  readonly tone?: 'positive' | 'negative' | 'plain';
  readonly value: string | null;
}) {
  return (
    <View style={styles.part}>
      <Text style={styles.partLabel}>{label}</Text>
      {value === null ? (
        <SkeletonText role="label" width={56} />
      ) : (
        <ConcealedValue
          hidden={hidden}
          // A tone is a claim about the figure. Once the figure is masked the mask must not keep
          // making it, so the mask alone returns to the plain colour while the value fades out
          // still wearing its own.
          maskStyle={styles.partValue}
          style={[
            styles.partValue,
            tone === 'positive' && styles.positive,
            tone === 'negative' && styles.negative,
          ]}
          value={value}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing.md },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heroCopy: { flex: 1, minWidth: 0, gap: 2 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // `textSecondary`, not `textMuted`. These name the figures under them, and against a violet
  // gradient rather than the near-black page they were judged on, muted grey lost too much of its
  // contrast to be read at caption size.
  label: { ...typography.caption, color: colors.textSecondary },
  // The currency sits at the figure's own size and weight. A smaller muted symbol was tried and
  // reads as an annotation on the number rather than as part of it.
  hero: {
    ...interfaceType.amountLarge,
    fontSize: typography.display.fontSize,
    lineHeight: typography.display.lineHeight,
    color: colors.textPrimary,
  },
  // Holds the figure's line so the move below does not shift when the number lands.
  heroPending: { height: typography.display.lineHeight, justifyContent: 'center' },
  activate: {
    minHeight: layout.minTouchTarget,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    justifyContent: 'center',
    borderRadius: radii.sm,
    backgroundColor: colors.accent,
  },
  activateLabel: { ...typography.label, color: colors.onAccent },
  // Boxy, and small: a capsule at this size would read as a button rather than as a figure's unit.
  pill: {
    overflow: 'hidden',
    paddingHorizontal: spacing.xxs,
    paddingVertical: 1,
    borderRadius: radii.xs,
  },
  // Carries the corner itself as well as the parent's clip — an absolutely positioned child of a
  // rounded, clipped View is the case Android is least reliable about clipping.
  pillTint: { opacity: 0.18, borderRadius: radii.xs },
  pillText: { ...typography.eyebrow, letterSpacing: 0, color: colors.textSecondary },
  reveal: {
    width: REVEAL_SIZE,
    height: REVEAL_SIZE,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  parts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
  part: { flexBasis: '42%', flexGrow: 1, minWidth: 0, gap: 2 },
  partLabel: { ...typography.caption, color: colors.textSecondary },
  partValue: {
    ...typography.label,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  positive: { color: colors.positive },
  negative: { color: colors.negative },
});
