import { NATIVE_MINT } from '@solana/spl-token';
import { useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { PressableScale } from '@/components/ui/PressableScale';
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
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

const LOGO_SIZE = 40;
const CARD_PADDING = spacing.sm; // 12
/** The logo's 20 radius plus the 12 of padding, the same card as the markets list. */
const CARD_RADIUS = LOGO_SIZE / 2 + CARD_PADDING; // 32
const USD_DECIMALS = 6;
const EMPTY_ICON = 48;

type Asset = {
  readonly id: string;
  readonly symbol: string;
  /** Where it is held: "Wallet", "$0.47 in trade", "Previous wallet". */
  readonly source: string;
  readonly mint: string | null;
  readonly baseUnits: bigint;
  /** Trading USDC with nothing left open: a tap returns it, for when the automatic return could not. */
  readonly returnable: boolean;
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
 * USDC is one row: what the wallet holds plus what is in trades, with the share in trades named under
 * it. Trading USDC goes back to the wallet on its own when the last trade closes; if that could not run,
 * the row says so and a tap returns it.
 */
export function AssetList({
  balances,
  legacySnapshot,
  onReturnCollateral,
  returnPending = false,
  snapshot,
}: {
  readonly balances: WalletBalances | null;
  readonly legacySnapshot: PhoenixPortfolioSnapshot | null;
  readonly onReturnCollateral: () => void;
  /** A return to the wallet is signed and still landing. */
  readonly returnPending?: boolean;
  readonly snapshot: PhoenixPortfolioSnapshot | null;
}) {
  const assets = useMemo(
    () => buildAssets(balances, snapshot, legacySnapshot, returnPending),
    [balances, legacySnapshot, returnPending, snapshot],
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
      <View style={styles.empty}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name="bag" size={EMPTY_ICON} />
        </View>
        <Text accessibilityRole="header" style={styles.emptyTitle}>No assets yet</Text>
        <ChunkyButton label="Deposit" onPress={() => openActionCard('receive')} size="compact" style={styles.emptyAction} />
      </View>
    );
  }
  return (
    <View style={styles.list}>
      {assets.map((asset) => (
        <AssetCard asset={asset} key={asset.id} onReturnCollateral={onReturnCollateral}>
          <TokenLogo size={LOGO_SIZE} url={asset.logoUrl} />
          <View style={styles.body}>
            <View style={styles.line}>
              <Text numberOfLines={1} style={styles.symbol}>{asset.symbol}</Text>
              {asset.usd === null ? (
                <Text style={[styles.usd, styles.absent]}>–</Text>
              ) : (
                <RollingText style={styles.usd} text={asset.usd} />
              )}
            </View>
            <View style={styles.line}>
              <Text numberOfLines={1} style={[styles.source, styles.shrink]}>{asset.source}</Text>
              <Text numberOfLines={1} style={styles.amount}>{asset.amount}</Text>
            </View>
          </View>
        </AssetCard>
      ))}
    </View>
  );
}

/** The card, pressable only when it has something to do. */
function AssetCard({ asset, children, onReturnCollateral }: {
  readonly asset: Asset;
  readonly children: ReactNode;
  readonly onReturnCollateral: () => void;
}) {
  const label = [asset.symbol, asset.source, asset.amount, asset.usd].filter(Boolean).join(', ');
  if (!asset.returnable) {
    return <View accessibilityLabel={label} accessible style={styles.card}>{children}</View>;
  }
  return (
    <PressableScale
      accessibilityHint="Reviews the USDC you can return to your wallet"
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onReturnCollateral}
      pressedScale={0.98}
      style={styles.card}
    >
      {children}
    </PressableScale>
  );
}

function AssetSkeleton() {
  return (
    <View style={styles.card}>
      <Skeleton height={LOGO_SIZE} radius={radii.pill} width={LOGO_SIZE} />
      <View style={styles.body}>
        <View style={styles.line}>
          <SkeletonText role="label" width={64} />
          <SkeletonText align="right" role="label" width={72} />
        </View>
        <View style={styles.line}>
          <SkeletonText role="caption" width={84} />
          <SkeletonText align="right" role="caption" width={64} />
        </View>
      </View>
    </View>
  );
}

function buildAssets(
  balances: WalletBalances | null,
  snapshot: PhoenixPortfolioSnapshot | null,
  legacySnapshot: PhoenixPortfolioSnapshot | null,
  returnPending: boolean,
): readonly Asset[] {
  if (balances === null) return [];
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
        returnable: false,
        amount: `${toastAmount(token.baseUnits, token.asset.decimals)} ${known?.symbol ?? token.asset.symbol}`,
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
      returnable: false,
      amount: `${toastAmount(equity, USD_DECIMALS)} USDC`,
      usd: formatDetailedUsd(amountFromBaseUnits(equity, USD_DECIMALS)),
      usdBaseUnits: equity,
      logoUrl: usdcMint === null ? null : metadata.get(usdcMint)?.imageUrl ?? null,
    }];
  };

  return [
    ...withTradingUsdc(fromWallet(balances.mainWallet, 'Wallet', 'main'), fromPhoenix(snapshot, '', 'trading')[0], snapshot, returnPending),
    ...fromWallet(balances.tradingWallet, 'Previous wallet', 'previous'),
    ...fromPhoenix(legacySnapshot, 'Previous trading', 'phoenix-previous'),
  ].sort((left, right) => {
    if (left.usdBaseUnits === null) return right.usdBaseUnits === null ? 0 : 1;
    if (right.usdBaseUnits === null) return -1;
    return left.usdBaseUnits === right.usdBaseUnits ? 0 : left.usdBaseUnits > right.usdBaseUnits ? -1 : 1;
  });
}

/**
 * The wallet's rows with the trading account's USDC folded into the wallet's USDC row: one USDC, its total,
 * and under it the share that is in trades (or, with nothing open, waiting to go back to the wallet).
 */
function withTradingUsdc(
  wallet: readonly Asset[],
  trading: Asset | undefined,
  snapshot: PhoenixPortfolioSnapshot | null,
  returnPending: boolean,
): Asset[] {
  if (trading === undefined) return [...wallet];
  const flat = snapshot !== null && snapshot.positions.length === 0 && snapshot.orders.every((order) => order.reduceOnly);
  const returnable = flat && !returnPending && parseAmount(snapshot.availableToWithdraw, USD_DECIMALS).baseUnits > 0n;
  const share = `${formatDetailedUsd(amountFromBaseUnits(trading.baseUnits, USD_DECIMALS))} ${
    returnPending ? 'returning' : returnable ? 'to return' : 'on Phoenix'}`;
  const index = wallet.findIndex((asset) => asset.mint !== null && asset.mint === trading.mint);
  const held = index < 0 ? null : wallet[index] ?? null;
  const total = trading.baseUnits + (held?.baseUnits ?? 0n);
  const usdBaseUnits = held === null ? trading.usdBaseUnits
    : held.usdBaseUnits === null || trading.usdBaseUnits === null ? null : held.usdBaseUnits + trading.usdBaseUnits;
  const merged: Asset = {
    ...(held ?? trading),
    id: held?.id ?? 'trading:usdc',
    source: share,
    baseUnits: total,
    amount: `${toastAmount(total, USD_DECIMALS)} ${held?.symbol ?? trading.symbol}`,
    usd: usdBaseUnits === null ? null : formatDetailedUsd(amountFromBaseUnits(usdBaseUnits, USD_DECIMALS)),
    usdBaseUnits,
    returnable,
  };
  return index < 0 ? [...wallet, merged] : wallet.map((asset, at) => (at === index ? merged : asset));
}

const styles = StyleSheet.create({
  // Pulled out 12 so, like the markets list, the card's content lands on the screen gutter.
  list: { gap: spacing.xs, marginHorizontal: -CARD_PADDING },
  card: {
    minHeight: 72,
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
  body: { flex: 1, minWidth: 0, gap: 1 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  shrink: { flexShrink: 1 },
  // 16.86:1 on the card.
  symbol: { ...typography.rowLabel, flexShrink: 1, color: colors.textPrimary },
  usd: { ...typography.rowLabel, color: colors.textPrimary, fontVariant: ['tabular-nums'], textAlign: 'right' },
  absent: { color: colors.textMuted },
  // Semibold secondary ink, 7.55:1 on the card.
  source: { ...typography.label, color: colors.textSecondary },
  amount: { ...typography.label, color: colors.textSecondary, fontVariant: ['tabular-nums'], textAlign: 'right' },
  empty: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
  },
  emptyTitle: { ...typography.rowLabel, color: colors.textPrimary },
  emptyAction: { minWidth: 200, marginTop: spacing.xs },
});
