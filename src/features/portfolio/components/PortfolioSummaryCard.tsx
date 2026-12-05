import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { EyeIcon } from '@/assets/svg/EyeIcon';
import { SkeletonText } from '@/components/feedback/Skeleton';
import {
  GOOEY_PRESS_EFFECT,
  PressableScale,
} from '@/components/ui/PressableScale';
import {
  money,
  percent,
  totalFunds,
  unrealizedRate,
} from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { ConcealFade, ConcealedValue } from '@/components/ui/ConcealedValue';
import {
  FundingActions,
  type FundingAction,
} from '@/features/portfolio/components/FundingActions';
import { PortfolioActivityRow } from '@/features/portfolio/components/PortfolioActivityRow';
import { useLiveUnrealized } from '@/features/portfolio/hooks/useLiveUnrealized';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { colors, gradients, interfaceType, layout, radii, spacing } from '@/theme/tokens';

/** Invisible box around the eye. With `hitSlop` on top it clears the 48pt minimum target. */
const REVEAL_SIZE = 34;

/**
 * The balance, what it is made of, and what to do with it.
 *
 * This owns its own hero rather than embedding `AccountOverviewCard` the way it used to. The two
 * layouts have diverged — home wants a quiet four-cell grid under the figure, this wants a lit panel
 * with the activity split out below it — and one component serving both would have meant a flag per
 * difference. The figures themselves stay shared, in `domain/portfolio/accountFigures`, so the two
 * screens cannot drift on what a balance is.
 *
 * `hidden` lives here because it has to cover the activity cards too. Leaving it inside the hero
 * would have masked the balance while the unrealized PnL sat in the open underneath, which defeats
 * most of what the eye is for.
 */
export function PortfolioSummaryCard({
  balances,
  legacyPortfolio,
  onAction,
  onViewAssets,
  portfolio,
}: {
  readonly balances: WalletBalances | null;
  readonly legacyPortfolio: PhoenixPortfolioSnapshot | null;
  readonly onAction: (action: FundingAction) => void;
  readonly onViewAssets: () => void;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
}) {
  // Session-scoped on purpose: this exists for the moment someone is standing behind you, not as a
  // setting. Persisting it would belong in preferences and be a deliberate choice, not one tap.
  const [hidden, setHidden] = useState(false);

  const totalDisplay = money(totalFunds(balances, portfolio, legacyPortfolio));

  return (
    <View style={styles.stack}>
      <LinearGradient
        colors={gradients.profilePanel.colors}
        end={{ x: 1, y: 1 }}
        locations={gradients.profilePanel.locations}
        start={{ x: 0, y: 0 }}
        style={styles.card}
      >
        <LinearGradient
          colors={gradients.cardSheen.colors}
          end={{ x: 0.5, y: 1 }}
          locations={gradients.cardSheen.locations}
          pointerEvents="none"
          start={{ x: 0.5, y: 0 }}
          style={StyleSheet.absoluteFill}
        />

        {/* Both controls ride the label's line rather than the figure's. Beside the figure they would
            have been competing with it for the same row: a balance in the tens of thousands is close
            to 200pt of display type, and `numberOfLines={1}` would have ellipsised the number to keep
            them — truncating the one thing the card exists to show. Up here the figure below gets the
            card's full width at any magnitude. */}
        <View style={styles.heroRow}>
          <Text style={styles.label}>Total balance</Text>

          <PressableScale
            accessibilityHint="Opens wallet holdings and trading equity"
            accessibilityLabel="View assets"
            accessibilityRole="button"
            onPress={onViewAssets}
            style={styles.assets}
          >
            <Text style={styles.assetsText}>
              Assets
            </Text>
            <ChevronIcon />
          </PressableScale>

          <PressableScale
            accessibilityHint="Hides every balance on this screen until tapped again"
            accessibilityLabel={hidden ? 'Show balances' : 'Hide balances'}
            accessibilityRole="button"
            accessibilityState={{ checked: hidden }}
            hitSlop={12}
            onPress={() => setHidden((value) => !value)}
            style={styles.reveal}
            {...GOOEY_PRESS_EFFECT}
          >
            <EyeIcon hidden={hidden} />
          </PressableScale>
        </View>

        <View style={styles.valueRow}>
          {totalDisplay === null ? (
            <View style={styles.heroPending}>
              <SkeletonText metrics={interfaceType.amountLarge} width={168} />
            </View>
          ) : (
            <ConcealedValue
              accessibilityLiveRegion="polite"
              hidden={hidden}
              style={styles.hero}
              value={totalDisplay}
            />
          )}
          <LiveTrendPill hidden={hidden} portfolio={portfolio} />
        </View>

        <FundingActions onAction={onAction} />
      </LinearGradient>

      <PortfolioActivityRow hidden={hidden} portfolio={portfolio} />
    </View>
  );
}

/**
 * The pill, from the same live profit and loss as the PnL card and the positions, so it moves with them
 * rather than a snapshot behind. Its own component, so a price tick redraws the pill and not the card.
 */
function LiveTrendPill({
  hidden,
  portfolio,
}: {
  readonly hidden: boolean;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
}) {
  const { pnl } = useLiveUnrealized(portfolio);
  return <TrendPill hidden={hidden} value={unrealizedRate(portfolio, pnl)} />;
}

/**
 * The unrealized move as a rate of the deposited balance, in a tinted capsule beside the figure.
 *
 * Dropped rather than faked when there is no deposited balance to measure against. While balances
 * are hidden, its original footprint remains and its value becomes a neutral mask, so the toggle does
 * not move the row. The amount behind this rate is on the PnL card below, so neither figure is shown
 * twice.
 */
function TrendPill({
  hidden,
  value,
}: {
  readonly hidden: boolean;
  readonly value: number | null;
}) {
  if (value === null) return null;

  const flat = value === 0;
  const down = value < 0;
  const tint = hidden || flat
    ? colors.textMuted
    : down
      ? colors.negative
      : colors.positive;

  return (
    <View style={styles.pill}>
      {/* The tint is a layer, not opacity on the capsule: dimming the container would take the
          percentage down with it and leave the text unreadable. */}
      <View style={[StyleSheet.absoluteFill, styles.pillTint, { backgroundColor: tint }]} />
      {flat ? null : (
        <ConcealFade hidden={hidden}>
          <TrendArrow color={tint} down={down} />
        </ConcealFade>
      )}
      <ConcealedValue
        hidden={hidden}
        maxFontSizeMultiplier={1.2}
        style={[styles.pillText, { color: tint }]}
        value={percent(value)}
      />
    </View>
  );
}

function TrendArrow({ color, down }: { readonly color: string; readonly down: boolean }) {
  return (
    <Svg height={10} viewBox="0 0 12 12" width={10}>
      <Path d={down ? 'M6 10 1.5 3h9L6 10Z' : 'M6 2l4.5 7h-9L6 2Z'} fill={color} />
    </Svg>
  );
}

function ChevronIcon() {
  return (
    <Svg height={13} viewBox="0 0 24 24" width={13}>
      <Path
        d="m9 6 6 6-6 6"
        fill="none"
        stroke={colors.textPrimary}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2.6}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  card: {
    overflow: 'hidden',
    gap: spacing.md,
    padding: spacing.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glassEdge,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
  },
  heroRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  label: { ...interfaceType.overline, flex: 1, minWidth: 0, color: colors.textSecondary },
  assets: {
    minHeight: layout.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.xs,
  },
  assetsText: { ...interfaceType.controlCompact, color: colors.textPrimary },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  // The currency sits at the figure's own size and weight. A smaller muted symbol reads as an
  // annotation on the number rather than as part of it.
  hero: { ...interfaceType.amountLarge, color: colors.textPrimary },
  // Holds the figure's line so the row below does not shift when the number lands.
  heroPending: { height: interfaceType.amountLarge.lineHeight, justifyContent: 'center' },
  reveal: {
    width: REVEAL_SIZE,
    height: REVEAL_SIZE,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Capsule, not the boxy pill on the home grid: at this size beside a display figure it is an
  // attached badge rather than a competing control.
  pill: {
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.xs,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  // Carries the corner itself as well as the parent's clip — an absolutely positioned child of a
  // rounded, clipped View is the case Android is least reliable about clipping.
  pillTint: { opacity: 0.18, borderRadius: radii.pill },
  pillText: interfaceType.badge,
});
