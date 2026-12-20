import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { CARD_RESIZE } from '@/components/ui/ActionCard';
import { NATIVE_MINT } from '@solana/spl-token';
import { useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { FitText } from '@/components/ui/FitText';
import { RollingText } from '@/components/motion/RollingText';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatDetailedUsd, parseAmount } from '@/domain/money/amount';
import { valueTokenHoldingsUsd } from '@/domain/money/tokenValuation';
import type { WalletBalance, WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { toastAmount } from '@/features/portfolio/components/cardForm/amountEntry';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { listWalletTokens } from '@/features/portfolio/components/withdrawalAssets';
import { listTradingCollateralOptions } from '@/integrations/perps/providerCollateral';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { openActionCard } from '@/storage/actionCard';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const LOGO_SIZE = dp(40);
const CARD_PADDING = spacing.sm; // 12
/** The logo's 20 radius plus the 12 of padding, the same card as the markets list. */
const CARD_RADIUS = LOGO_SIZE / 2 + CARD_PADDING; // 32
const USD_DECIMALS = 6;
const EMPTY_ICON = dp(48);

export type Asset = {
  readonly id: string;
  readonly symbol: string;
  /** Where it is held, including any share on Phoenix for combined USDC. */
  readonly source: string;
  readonly breakdown?: {
    readonly wallet: string;
    readonly trading: string;
  };
  readonly mint: string | null;
  readonly baseUnits: bigint;
  readonly amount: string;
  readonly usd: string | null;
  readonly usdBaseUnits: bigint | null;
  readonly logoUrl: string | null;
};

/**
 * What the account holds, one card per asset like the markets list: the token's logo (from the
 * token metadata read, never bundled), its symbol and where it is held, and on the right its dollar
 * value over the token amount, largest first; a token without a price sits after the priced ones.
 *
 * The combined USDC row also shows how much is held in each account.
 */
export function AssetList({
  balances,
  legacySnapshot,
  transferPending,
  snapshot,
}: {
  readonly balances: WalletBalances | null;
  readonly legacySnapshot: PhoenixPortfolioSnapshot | null;
  readonly transferPending: boolean;
  readonly snapshot: PhoenixPortfolioSnapshot | null;
}) {
  const reduceMotion = useReducedMotion();
  const assets = useMemo(
    () => stickyOrder(buildAssets(balances, snapshot, legacySnapshot, transferPending)),
    [balances, legacySnapshot, snapshot, transferPending],
  );

  if (balances === null) {
    return (
      <View accessibilityLabel="Loading assets" accessibilityRole="progressbar" style={styles.list}>
        {[0, 1, 2].map((key) => <AssetSkeleton key={key} />)}
      </View>
    );
  }
  if (assets.length === 0) {
    // Centred in the space below, the same shape as the empty positions view.
    return (
      <Animated.View {...(reduceMotion ? {} : { entering: FADE_IN })} style={styles.empty}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name="bag" size={EMPTY_ICON} />
        </View>
        <Text accessibilityRole="header" style={styles.emptyTitle}>No assets yet</Text>
        <ChunkyButton label="Deposit" onPress={() => openActionCard('receive')} size="compact" style={styles.emptyAction} />
      </Animated.View>
    );
  }
  // Each row fades in where its placeholder was, and when the balances re-sort a row glides to its
  // new place on the card curve rather than jumping. Figures roll; nothing blanks on a refresh.
  return (
    <View style={styles.list}>
      {assets.map((asset) => (
        <Animated.View
          key={asset.id}
          {...(reduceMotion ? {} : { entering: FADE_IN, exiting: FADE_OUT, layout: CARD_RESIZE })}
        >
          <AssetCard
            accessibilityLabel={[
              asset.symbol, asset.source, asset.amount, asset.usd,
              ...(asset.breakdown === undefined ? [] : [
                `Wallet ${asset.breakdown.wallet}`, `Trading ${asset.breakdown.trading}`,
              ]),
            ].filter(Boolean).join(', ')}
            amount={asset.amount}
            logo={<TokenLogo size={LOGO_SIZE} url={asset.logoUrl} />}
            source={asset.source}
            symbol={asset.symbol}
            value={asset.usd}
          >
            {asset.breakdown === undefined ? null : (
              <>
                <View style={styles.line}>
                  <Text style={styles.source}>Wallet</Text>
                  <Text style={[styles.amount, styles.shrink]}>{asset.breakdown.wallet}</Text>
                </View>
                <View style={styles.line}>
                  <Text style={styles.source}>Trading</Text>
                  <Text style={[styles.amount, styles.shrink]}>{asset.breakdown.trading}</Text>
                </View>
              </>
            )}
          </AssetCard>
        </Animated.View>
      ))}
    </View>
  );
}

/** The logo slot's size on an asset card, for a mark drawn in place of a fetched logo. */
export const ASSET_LOGO_SIZE = LOGO_SIZE;

/**
 * One asset's card, the markets list's shape: the logo, then two lines on one centre (the ticker and its lead
 * figure, then where it is held and the token amount), the figures rolling as they refresh. `value` null is a
 * dash; `children` adds lines under the two (the combined USDC's breakdown). Read as one element.
 */
export function AssetCard({ accessibilityLabel, amount, children, logo, source, symbol, value }: {
  readonly accessibilityLabel: string;
  readonly amount: string;
  readonly children?: ReactNode;
  readonly logo: ReactNode;
  readonly source: string;
  readonly symbol: string;
  readonly value: string | null;
}) {
  return (
    <View accessibilityLabel={accessibilityLabel} accessible style={styles.card}>
      {logo}
      <View style={styles.body}>
        <View style={styles.line}>
          <Text numberOfLines={1} style={styles.symbol}>{symbol}</Text>
          {value === null ? (
            <Text style={[styles.usd, styles.absent]}>–</Text>
          ) : (
            <RollingText style={styles.usd} text={value} />
          )}
        </View>
        <View style={styles.line}>
          <FitText containerStyle={styles.shrink} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.source}>{source}</FitText>
          <RollingText style={styles.amount} text={amount} />
        </View>
        {children}
      </View>
    </View>
  );
}

/** A loading asset card, the shape of the one coming. */
export function AssetSkeleton() {
  return (
    <View style={styles.card}>
      <Skeleton height={LOGO_SIZE} radius={radii.pill} width={LOGO_SIZE} />
      <View style={styles.body}>
        <View style={styles.line}>
          <SkeletonText metrics={typography.assetTicker} width={dp(64)} />
          <SkeletonText align="right" metrics={typography.assetValue} width={dp(72)} />
        </View>
        <View style={styles.line}>
          <SkeletonText metrics={typography.assetDetail} width={dp(84)} />
          <SkeletonText align="right" metrics={typography.assetAmount} width={dp(64)} />
        </View>
      </View>
    </View>
  );
}

/**
 * The rows' order, remembered for the session: the first time every row has its dollar value, the list is
 * set largest first and that order is kept, so the rows never trade places when the screen is opened
 * again or a figure refreshes (prices and the Trading Account arrive at different moments, and a fresh
 * sort on each was what swapped them). A row that appears later goes after the known ones by value; one
 * that leaves simply goes. Until the first full set of values, rows hold a fixed order (USDC, SOL, then by
 * name), so they never jump between partial values either.
 */
let rememberedOrder: readonly string[] = [];
function stickyOrder(assets: readonly Asset[]): readonly Asset[] {
  if (assets.length === 0) return assets;
  const priced = assets.every((asset) => asset.usdBaseUnits !== null);
  if (rememberedOrder.length === 0) {
    if (!priced) return [...assets].sort(byFixedRank);
    rememberedOrder = [...assets].sort(byValue).map((asset) => asset.id);
  }
  const rank = new Map(rememberedOrder.map((id, at) => [id, at]));
  const known = assets.filter((asset) => rank.has(asset.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  const added = assets.filter((asset) => !rank.has(asset.id)).sort(byValue);
  if (added.length > 0 && priced) rememberedOrder = [...known, ...added].map((asset) => asset.id);
  return [...known, ...added];
}
function byValue(left: Asset, right: Asset): number {
  if (left.usdBaseUnits === null) return right.usdBaseUnits === null ? byFixedRank(left, right) : 1;
  if (right.usdBaseUnits === null) return -1;
  return left.usdBaseUnits === right.usdBaseUnits ? byFixedRank(left, right) : left.usdBaseUnits > right.usdBaseUnits ? -1 : 1;
}
function byFixedRank(left: Asset, right: Asset): number {
  const rank = (asset: Asset) => (asset.symbol === 'USDC' ? 0 : asset.symbol === 'SOL' ? 1 : 2);
  return rank(left) - rank(right) || left.symbol.localeCompare(right.symbol) || left.id.localeCompare(right.id);
}

/**
 * A token amount short enough for the row: two places from 1 up, four significant figures under 1
 * (`0.8361`, `0.001981`), never the token's full precision.
 */
export function rowAmount(baseUnits: bigint, decimals: number, symbol: string): string {
  const scale = 10n ** BigInt(decimals);
  if (baseUnits >= scale) return `${toastAmount(baseUnits, decimals)} ${symbol}`;
  const digits = baseUnits.toString().padStart(decimals, '0');
  const first = digits.search(/[1-9]/u);
  if (first < 0) return `0 ${symbol}`;
  const kept = digits.slice(0, Math.min(decimals, first + 4)).replace(/0+$/u, '');
  return `0.${kept} ${symbol}`;
}

/** Everything held, unmerged and where it is held: the wallet's tokens, the Trading Account, the previous wallet. */
export type Holdings = {
  readonly wallet: readonly Asset[];
  readonly trading: Asset | undefined;
  readonly previous: readonly Asset[];
  readonly previousTrading: readonly Asset[];
};

function buildAssets(
  balances: WalletBalances | null,
  snapshot: PhoenixPortfolioSnapshot | null,
  legacySnapshot: PhoenixPortfolioSnapshot | null,
  transferPending: boolean,
): readonly Asset[] {
  const held = listHoldings(balances, snapshot, legacySnapshot);
  if (held === null) return [];
  return [
    ...withTradingUsdc(held.wallet, held.trading, snapshot, transferPending),
    ...held.previous,
    ...held.previousTrading,
  ];
}

/**
 * What the account holds, each holding where it is held and valued in USD: the list the asset rows merge
 * and the portfolio analysis divides. `null` until the balances have loaded.
 */
export function listHoldings(
  balances: WalletBalances | null,
  snapshot: PhoenixPortfolioSnapshot | null,
  legacySnapshot: PhoenixPortfolioSnapshot | null,
): Holdings | null {
  if (balances === null) return null;
  const config = readAppConfig();
  const configured = config.ok
    ? listTradingCollateralOptions(config.value.perps.usdcMint, config.value.perps.usdtMint)
    : [];
  const metadata = balances.tokenMetadata;
  const usdcMint = config.ok ? config.value.perps.usdcMint : null;

  const fromWallet = (wallet: WalletBalance | null, source: string, prefix: string): Asset[] =>
    listWalletTokens(wallet, configured).flatMap((token) => {
      if (token.baseUnits === null || token.baseUnits <= 0n) return [];
      const mint = token.asset.kind === 'native' ? NATIVE_MINT.toBase58() : token.asset.mint;
      const prices = wallet?.valuation?.prices ?? null;
      const value = prices === null
        ? null
        : valueTokenHoldingsUsd([{ mint, baseUnits: token.baseUnits, decimals: token.asset.decimals }], prices);
      const usdBaseUnits = value === null || value.unpricedAssetCount > 0 ? null : value.usdBaseUnits;
      const known = metadata.get(token.asset.mint);
      return [{
        id: `${prefix}:${token.id ?? token.asset.mint}`,
        symbol: known?.symbol ?? token.asset.symbol,
        source,
        mint,
        baseUnits: token.baseUnits,
        amount: rowAmount(token.baseUnits, token.asset.decimals, known?.symbol ?? token.asset.symbol),
        usd: usdBaseUnits === null ? null : formatDetailedUsd(amountFromBaseUnits(usdBaseUnits, USD_DECIMALS)),
        usdBaseUnits,
        logoUrl: known?.imageUrl ?? null,
      }];
    });

  const fromPhoenix = (venue: PhoenixPortfolioSnapshot | null, source: string, id: string): Asset[] => {
    if (venue === null || venue.initialized !== true) return [];
    let equity: bigint;
    try {
      equity = parseAmount(venue.accountEquity, USD_DECIMALS).baseUnits;
    } catch {
      return [];
    }
    if (equity <= 0n) return [];
    return [{
      id,
      symbol: 'USDC',
      source,
      mint: usdcMint,
      baseUnits: equity,
      amount: rowAmount(equity, USD_DECIMALS, 'USDC'),
      usd: formatDetailedUsd(amountFromBaseUnits(equity, USD_DECIMALS)),
      usdBaseUnits: equity,
      logoUrl: usdcMint === null ? null : metadata.get(usdcMint)?.imageUrl ?? null,
    }];
  };

  return {
    wallet: fromWallet(balances.mainWallet, 'Wallet', 'main'),
    trading: fromPhoenix(snapshot, 'Trading', 'trading')[0],
    previous: fromWallet(balances.tradingWallet, 'Old wallet', 'previous'),
    previousTrading: fromPhoenix(legacySnapshot, 'Old trading', 'phoenix-previous'),
  };
}

/**
 * The USDC total includes wallet holdings and Phoenix equity. Show reserved margin when there
 * is exposure, and show where the Phoenix share is held when the account is flat.
 */
function withTradingUsdc(
  wallet: readonly Asset[],
  trading: Asset | undefined,
  snapshot: PhoenixPortfolioSnapshot | null,
  transferPending: boolean,
): Asset[] {
  if (trading === undefined) return [...wallet];
  const flat = snapshot !== null && snapshot.positions.length === 0 && snapshot.orders.every((order) => order.reduceOnly);
  const spendable = snapshot === null ? 0n : parseAmount(snapshot.availableToSpend, USD_DECIMALS).baseUnits;
  const reserved = trading.baseUnits > spendable ? trading.baseUnits - spendable : 0n;
  const shareAmount = (value: bigint) => formatDetailedUsd(amountFromBaseUnits(value, USD_DECIMALS));
  const index = wallet.findIndex((asset) => asset.mint !== null && asset.mint === trading.mint);
  const held = index < 0 ? null : wallet[index] ?? null;
  // Keep reserved margin visible alongside the wallet and trading balances.
  const share = transferPending ? 'Moving'
    : !flat && reserved > 0n ? `${shareAmount(reserved)} in trade`
      : held === null ? 'Trading' : 'Total';
  const total = trading.baseUnits + (held?.baseUnits ?? 0n);
  const usdBaseUnits = held === null ? trading.usdBaseUnits
    : held.usdBaseUnits === null || trading.usdBaseUnits === null ? null : held.usdBaseUnits + trading.usdBaseUnits;
  const merged: Asset = {
    ...(held ?? trading),
    id: held?.id ?? 'trading:usdc',
    source: share,
    ...(held === null ? {} : { breakdown: { wallet: held.amount, trading: trading.amount } }),
    baseUnits: total,
    amount: rowAmount(total, USD_DECIMALS, held?.symbol ?? trading.symbol),
    usd: usdBaseUnits === null ? null : formatDetailedUsd(amountFromBaseUnits(usdBaseUnits, USD_DECIMALS)),
    usdBaseUnits,
  };
  return index < 0 ? [...wallet, merged] : wallet.map((asset, at) => (at === index ? merged : asset));
}

const FADE_IN = FadeIn.duration(motion.valueFadeMs);
const FADE_OUT = FadeOut.duration(motion.swapCheck.exitMs);

const styles = StyleSheet.create({
  // On the screen's 16pt line, like every other block on Portfolio.
  list: { gap: spacing.xs },
  card: {
    minHeight: dp(72),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: CARD_PADDING,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: light.sheet,
  },
  // Two lines on one centre: the ticker and its value, then where it is held and the amount. The right
  // column ends on the card's padding, so every value lines up down the list.
  body: { flex: 1, minWidth: 0, gap: dp(2) },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  shrink: { flexShrink: 1, minWidth: 0, alignSelf: 'center' },
  // Inter Bold 16, 16.9:1 on the card.
  symbol: { ...typography.assetTicker, flexShrink: 1, minWidth: 0, color: colors.textPrimary },
  // Inter Bold 17, the row's lead figure, 16.9:1.
  usd: { ...typography.assetValue, color: colors.textPrimary, textAlign: 'right' },
  absent: { color: colors.textMuted },
  // Inter Medium 14 in the secondary ink, 7.9:1 on the card: clear, a step under the line above.
  source: { ...typography.assetDetail, color: colors.textSecondary },
  amount: { ...typography.assetAmount, color: colors.textSecondary, textAlign: 'right' },
  empty: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
  },
  emptyTitle: { ...typography.rowLabel, color: colors.textPrimary },
  emptyAction: { minWidth: dp(200), marginTop: spacing.xs },
});
