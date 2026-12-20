import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { SolanaMark } from '@/assets/svg/brand/SolanaMark';
import { LineIcon } from '@/assets/svg/line/LineIcon';
import { UsdcMark } from '@/assets/svg/UsdcMark';
import { Loader } from '@/components/feedback/Loader';
import { PressableScale } from '@/components/ui/PressableScale';
import type { Amount } from '@/domain/money/amount';
import { ASSET_LOGO_SIZE, AssetCard, AssetSkeleton, rowAmount } from '@/features/portfolio/components/AssetList';
import { useDevnetBalances } from '@/features/portfolio/hooks/useDevnetBalances';
import { showAppToast } from '@/storage/appToast';
import { dp } from '@/theme/density';
import { colors, interfaceType, layout, light, motion, radii, spacing } from '@/theme/tokens';

const REFRESH_ICON = dp(18);
const KEY = dp(36);
const SLOT_IN = FadeIn.duration(motion.valueFadeMs);
const SLOT_OUT = FadeOut.duration(motion.swapCheck.exitMs);
const HIDDEN = '•••••';

/** SOL's logo in the asset cards' slot: Solana's gradient mark centred on its dark disc. */
function SolLogo() {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.solPlate}>
      <SolanaMark width={ASSET_LOGO_SIZE * 0.5} />
    </View>
  );
}

/**
 * The devnet wallet's test funds under the assets, set as the mainnet asset cards are: a section heading with
 * a round refresh key (a loader while it reads), then one card per token with its logo, the amount as the lead
 * figure, and where it is held. "Test funds" stands where a dollar value would, so nobody reads them as
 * money (they are left out of the portfolio total). A failed read is a toast, once; the cards keep their last
 * figures, and the key reads again.
 */
export function DevnetBalancesCard({ owner, hidden }: {
  readonly owner: string;
  readonly hidden: boolean;
}) {
  const { balances, status, refresh } = useDevnetBalances(owner);
  const loading = status === 'loading';
  const failed = status === 'error';
  const toasted = useRef(false);
  useEffect(() => {
    if (!failed) {
      toasted.current = false;
      return;
    }
    if (toasted.current) return;
    toasted.current = true;
    showAppToast({ outcome: 'error', message: 'Couldn’t load devnet funds.' });
  }, [failed]);
  const row = (symbol: 'SOL' | 'USDC', amount: Amount | undefined) => {
    const figure = amount === undefined ? null : rowAmount(amount.baseUnits, amount.decimals, symbol);
    const shown = hidden ? HIDDEN : figure;
    return (
      <AssetCard
        accessibilityLabel={`${symbol}, devnet wallet, ${hidden ? 'hidden' : figure ?? 'unavailable'}, test funds`}
        amount="Test funds"
        key={symbol}
        logo={symbol === 'SOL' ? <SolLogo /> : <UsdcMark size={ASSET_LOGO_SIZE} />}
        source="Devnet wallet"
        symbol={symbol}
        value={shown}
      />
    );
  };
  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={styles.heading}>Devnet</Text>
        <PressableScale
          accessibilityLabel={loading ? 'Refreshing devnet balances' : 'Refresh devnet balances'}
          accessibilityRole="button"
          accessibilityState={{ busy: loading, disabled: loading }}
          disabled={loading}
          hitSlop={(layout.minTouchTarget - KEY) / 2}
          onPress={refresh}
          pressedScale={0.92}
          style={styles.key}
        >
          {loading ? (
            <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key="loader">
              <Loader color={light.link} />
            </Animated.View>
          ) : (
            <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key="icon">
              <LineIcon color={light.link} name="retry" size={REFRESH_ICON} />
            </Animated.View>
          )}
        </PressableScale>
      </View>
      {balances === null ? (
        <View accessibilityLabel="Loading devnet balances" accessibilityRole="progressbar" style={styles.list}>
          <AssetSkeleton />
          <AssetSkeleton />
        </View>
      ) : (
        <Animated.View entering={SLOT_IN} style={styles.list}>
          {row('SOL', balances.sol)}
          {row('USDC', balances.usdc)}
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Its own section under the assets, on the same 8 gap as the asset cards.
  section: { marginTop: spacing.lg, gap: spacing.xs },
  head: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm,
    paddingHorizontal: spacing.xxs, minHeight: KEY,
  },
  // The Portfolio sections' heading (Open orders), 16.9:1 on the page.
  heading: { ...interfaceType.headline, color: colors.textPrimary },
  // A round white key on the grey page, the refresh line icon in the link violet (6.6:1 on white).
  key: {
    width: KEY, height: KEY, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: light.sheet,
  },
  list: { gap: spacing.xs },
  solPlate: {
    width: ASSET_LOGO_SIZE, height: ASSET_LOGO_SIZE, borderRadius: ASSET_LOGO_SIZE / 2, flexShrink: 0,
    alignItems: 'center', justifyContent: 'center', backgroundColor: light.solanaPlate,
  },
});
