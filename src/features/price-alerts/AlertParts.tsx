import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { LineIcon, type LineIconName } from '@/assets/svg/line/LineIcon';
import { PressableScale } from '@/components/ui/PressableScale';
import { SearchField } from '@/components/ui/SearchField';
import { readAppConfig } from '@/config/appConfig';
import { useSearchTokens } from '@/features/home/tokenSearch';
import { TokenLogo } from '@/features/portfolio/public';
import { MarketLogo, usePhoenixMarkets } from '@/features/trade/public';
import {
  REFERENCE_ASSETS, alertAssetKey, alertAssetName, alertAssetSymbol, type AlertAsset,
} from '@/integrations/price-alerts/protocol';
import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { dp, textCap } from '@/theme/density';
import { FitText } from '@/components/ui/FitText';

const LOGO = dp(36);
const KEY = dp(36);
const KEY_ICON = dp(20);
/** The asset key's remove key: a compact 28 white disc with a filled bin, 48 to touch with its slop. */
const REMOVE_KEY = dp(28);
const REMOVE_ICON = dp(15);
const REMOVE_SLOP = Math.max(0, (48 - REMOVE_KEY) / 2);

/** An action on a row: what it does (read aloud and used as its name), its line icon, and its handler. */
export type AlertRowAction = {
  readonly label: string;
  readonly icon: LineIconName;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly tone?: 'danger' | undefined;
};

/**
 * The price-alert card's shared parts, in the swap card's look: rows are flat grey keys on the card's
 * near-white face (never white on white), each with its mark, its name, and what it does at the right;
 * a row's actions are round white icon keys, a row that opens something is pressed as a whole, and the
 * header's one action is a small grey pill.
 */

/** The card's header: its title, and one action at the right as a small grey pill (`My alerts 2`). */
export function AlertHeader({ action, title }: {
  readonly action?: { readonly label: string; readonly icon: keyof typeof Ionicons.glyphMap; readonly onPress: () => void; readonly disabled?: boolean };
  readonly title: string;
}) {
  return (
    <View style={styles.header}>
      <FitText
        accessibilityRole="header"
        containerStyle={styles.titleBox}
        maxFontSizeMultiplier={textCap(1.15)}
        minScale={0.8}
        style={styles.title}
      >
        {title}
      </FitText>
      {action === undefined ? null : (
        <PressableScale
          accessibilityRole="button"
          accessibilityState={{ disabled: action.disabled === true }}
          disabled={action.disabled === true}
          hitSlop={6}
          onPress={action.onPress}
          pressedScale={0.96}
          style={styles.headerPill}
        >
          <Ionicons color={colors.textPrimary} name={action.icon} size={dp(15)} />
          <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={styles.pillText}>{action.label}</Text>
        </PressableScale>
      )}
    </View>
  );
}

/** The venue's coin logos by ticker, read once for the card (SOL, BTC, ETH and the rest it lists). */
export function useMarketLogos(enabled = true): ReadonlyMap<string, string> {
  const config = readAppConfig();
  const { markets } = usePhoenixMarkets(config.ok ? config.value.perps.phoenixApiOrigin : '', '', '', enabled);
  return useMemo(() => new Map(markets.filter((market) => market.iconUrl !== '').map((market) => [market.baseAsset, market.iconUrl])), [markets]);
}

/**
 * An asset's own logo: the token's image where the token list gave one, else the venue's logo for its
 * ticker (BTC, ETH, SOL), else, only if neither exists, the 3D coins.
 */
export function AssetMark({ asset, logos, size = LOGO }: {
  readonly asset: AlertAsset;
  readonly logos: ReadonlyMap<string, string>;
  readonly size?: number;
}) {
  const image = asset.kind === 'token' ? asset.token.imageUrl : null;
  if (image !== null) return <TokenLogo size={size} url={image} />;
  const symbol = alertAssetSymbol(asset);
  const venue = logos.get(symbol);
  if (venue !== undefined) return <MarketLogo size={size} symbol={symbol} url={venue} />;
  return <Icon3D name="coins" size={size} />;
}

/** A short notice under a form: the warning mark and a few words, read out as it appears. */
export function Notice({ text }: { readonly text: string }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><Icon3D name="warning" size={dp(18)} /></View>
      <Text style={styles.noticeText}>{text}</Text>
    </View>
  );
}

/**
 * The asset an alert is for, at the top of the setup: a grey key with its logo, ticker over name, and its
 * price now at the right (cents from $1 up), and a round delete key that takes the token off and goes
 * back to the picker; with no `onChange` (editing an alert) it has no key. `price` is null while it loads.
 */
export function AssetKey({ asset, disabled, logos, onChange, price }: {
  readonly asset: AlertAsset;
  readonly disabled: boolean;
  readonly logos: ReadonlyMap<string, string>;
  readonly onChange: (() => void) | undefined;
  readonly price: string | 'unavailable' | null;
}) {
  const content = (
    <>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><AssetMark asset={asset} logos={logos} /></View>
      <View style={styles.copy}>
        <Text numberOfLines={1} style={styles.rowTitle}>{alertAssetSymbol(asset)}</Text>
        <Text numberOfLines={1} style={styles.rowDetail}>{alertAssetName(asset)}</Text>
      </View>
      {price === null ? (
        <SkeletonText align="right" metrics={typography.rowFigure} width={dp(88)} />
      ) : (
        <FitText containerStyle={styles.priceBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.price}>
          {price === 'unavailable' ? '—' : price}
        </FitText>
      )}
    </>
  );
  const label = `${alertAssetName(asset)}, ${price === null ? 'checking price' : price === 'unavailable' ? 'price unavailable' : `now ${price}`}`;
  return (
    <View style={styles.row}>
      <View accessibilityLabel={label} accessible style={styles.assetInfo}>{content}</View>
      {/* Takes the token off and goes back to the picker; editing an alert keeps its token, so no key then. */}
      {onChange === undefined ? null : (
        <PressableScale
          accessibilityLabel={`Remove ${alertAssetSymbol(asset)}`}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          hitSlop={REMOVE_SLOP}
          onPress={onChange}
          pressedScale={0.88}
          style={[styles.removeKey, disabled && styles.disabled]}
        >
          <Ionicons color={colors.negative} name="trash" size={REMOVE_ICON} />
        </PressableScale>
      )}
    </View>
  );
}

/** One asset to pick: a grey key with its mark, ticker over name, and a chevron. */
export function AssetRow({ asset, detail, logos, onPress }: {
  readonly asset: AlertAsset;
  readonly detail?: string | undefined;
  readonly logos: ReadonlyMap<string, string>;
  readonly onPress: () => void;
}) {
  return (
    <PressableScale
      accessibilityLabel={`${alertAssetName(asset)}, ${alertAssetSymbol(asset)}`}
      accessibilityRole="button"
      onPress={onPress}
      pressedScale={0.985}
      style={styles.row}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><AssetMark asset={asset} logos={logos} /></View>
      <View style={styles.copy}>
        <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.rowTitle}>{alertAssetSymbol(asset)}</Text>
        <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.rowDetail}>{detail ?? alertAssetName(asset)}</Text>
      </View>
      <Ionicons color={colors.textMuted} name="chevron-forward" size={dp(18)} />
    </PressableScale>
  );
}

/**
 * A line in the manage list: its mark, title, an optional line under it, and its actions as round icon
 * keys. A row that opens something (a triggered alert opens its market) is pressed as a whole, so it has
 * no Open button; its keys still take their own presses.
 */
export function AlertRow({ actions, detail, disabled = false, icon, mark, onPress, opens, title, tone }: {
  readonly actions: readonly AlertRowAction[];
  readonly detail?: string | undefined;
  /** The row's own press is off for now (a save in flight); its keys carry their own state. */
  readonly disabled?: boolean;
  readonly icon: Icon3DName;
  /** Drawn in place of the 3D mark: a token's own logo. */
  readonly mark?: ReactNode;
  /** Pressing the row opens this; `opens` says what, for the screen reader (`Opens SOL`). */
  readonly onPress?: (() => void) | undefined;
  readonly opens?: string | undefined;
  readonly title: string;
  /** `danger` says the detail line is a problem to act on (the loss red). */
  readonly tone?: 'danger' | undefined;
}) {
  const content = (
    <>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{mark ?? <Icon3D name={icon} size={dp(28)} />}</View>
      <View style={styles.copy}>
        {/* One line each, always: the words are kept short, and on a narrow phone or at a large text
            size they shrink a little (to 80%) rather than break onto a second line. */}
        <FitText maxFontSizeMultiplier={textCap(1.15)} style={styles.rowTitle}>{title}</FitText>
        {detail === undefined ? null : (
          <FitText maxFontSizeMultiplier={textCap(1.15)} style={[styles.rowDetail, tone === 'danger' && styles.problem]}>{detail}</FitText>
        )}
      </View>
      <View style={styles.actions}>
        {actions.map((action) => <IconKey key={action.label} {...action} />)}
      </View>
    </>
  );
  if (onPress === undefined) return <View style={styles.row}>{content}</View>;
  return (
    <PressableScale
      accessibilityHint={opens === undefined ? undefined : `Opens ${opens}`}
      accessibilityLabel={detail === undefined ? title : `${title}, ${detail}`}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      pressedScale={0.985}
      style={styles.row}
    >
      {content}
    </PressableScale>
  );
}

/**
 * A row's action as a round white key on the grey row with a line icon: the label is its name for the
 * screen reader. 36 across, 48 to touch with its slop.
 */
function IconKey({ disabled = false, icon, label, onPress, tone }: AlertRowAction) {
  return (
    <PressableScale
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      pressedScale={0.9}
      style={[styles.key, disabled && styles.disabled]}
    >
      <LineIcon color={tone === 'danger' ? colors.negative : colors.textPrimary} name={icon} size={KEY_ICON} />
    </PressableScale>
  );
}

/** A small white pill on a grey key: an action that belongs to its row. */
export function Pill({ disabled = false, label, onPress, tone }: {
  readonly disabled?: boolean; readonly label: string; readonly onPress: () => void; readonly tone?: 'danger' | undefined;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      pressedScale={0.94}
      style={[styles.pill, disabled && styles.disabled]}
    >
      <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.pillText, tone === 'danger' && styles.danger]}>{label}</Text>
    </PressableScale>
  );
}

const SOL_FIRST: readonly AlertAsset[] = REFERENCE_ASSETS;
/** The picker always holds this many rows of room, so the card keeps one shape while results come and go. */
const SLOTS = 3;
/** A key's height: its 36 mark or its two lines, 12 above and below. */
const ROW = dp(66);
const SLOT_IN = FadeIn.duration(motion.valueFadeMs);
const SLOT_OUT = FadeOut.duration(motion.swapCheck.exitMs);

/**
 * The asset picker: the search field, a line saying what the list is, then the matches as grey keys with
 * their logos, in three fixed slots. The slots never change: a match fades into its slot as the old one
 * fades out (opacity only, no layout), a slot still waiting holds a key-shaped placeholder, and when
 * nothing matches the words sit over the empty slots. So typing, results arriving and clearing the field
 * never move the card or anything in it.
 */
export function AlertAssetPicker({ logos, onSelect, popular }: {
  readonly logos: ReadonlyMap<string, string>;
  readonly onSelect: (asset: AlertAsset) => void;
  readonly popular: readonly AlertAsset[];
}) {
  const { signer } = useTradingSession();
  const config = readAppConfig();
  const [query, setQuery] = useState('');
  const search = query.trim();
  const mint = isSwapMint(search) ? search : null;
  const matching = (popular.length > 0 ? popular : SOL_FIRST).filter((asset) => [alertAssetName(asset), alertAssetSymbol(asset), alertAssetKey(asset)]
    .some((value) => value.toLowerCase().includes(search.toLowerCase())));
  const { tokens, pending, failed } = useSearchTokens(config.ok ? config.value.api.origin : null, search, mint, signer);
  const assets = new Map(matching.map((asset) => [alertAssetKey(asset), asset]));
  for (const token of tokens as readonly SwapToken[]) if (!assets.has(token.mint)) assets.set(token.mint, { kind: 'token', token });
  const list = [...assets.values()].slice(0, SLOTS);
  const nothing = !pending && list.length === 0;
  return (
    <View style={styles.stack}>
      <SearchField autoCapitalize="none" flush onChangeText={setQuery} placeholder="Name, symbol or mint" value={query} />
      <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.section}>{search === '' ? 'Popular' : 'Results'}</Text>
      <View style={styles.slots}>
        {Array.from({ length: SLOTS }, (_, at) => {
          const asset = list[at];
          return (
            <View key={at} style={styles.slot}>
              {asset !== undefined ? (
                <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key={alertAssetKey(asset)}>
                  <AssetRow
                    asset={asset}
                    detail={search === '' || asset.kind !== 'token' ? undefined : `${alertAssetName(asset)} · ${asset.token.mint.slice(0, 4)}…${asset.token.mint.slice(-4)}`}
                    logos={logos}
                    onPress={() => onSelect(asset)}
                  />
                </Animated.View>
              ) : pending ? (
                <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key="pending">
                  <Skeleton height={ROW} radius={radii.lg - spacing.xxs} />
                </Animated.View>
              ) : null}
            </View>
          );
        })}
        {nothing ? (
          <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} pointerEvents="none" style={styles.emptyOverlay}>
            <Text accessibilityLiveRegion="polite" maxFontSizeMultiplier={textCap(1.3)} style={styles.empty}>
              {failed ? 'Token search unavailable.' : 'No matching tokens.'}
            </Text>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.xs },
  header: { minHeight: dp(36), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.xs },
  // Poppins Bold 20, the cards' titles, 16.9:1 on the card.
  // The title takes the room the pill leaves and shrinks a little to fit it rather than wrapping.
  titleBox: { flex: 1, alignSelf: 'center' },
  title: { ...typography.navTitle, color: colors.textPrimary },
  // A grey pill on the near-white card (surfaceElevated), the label in the primary ink (14.8:1).
  headerPill: {
    minHeight: dp(32),
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs + dp(2),
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  section: { ...typography.newsMeta, marginTop: spacing.xs, color: colors.textSecondary },
  // A flat grey key on the card, the inner 20 corner, 12 inside.
  row: {
    minHeight: dp(60),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.lg - spacing.xxs,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  copy: { flex: 1, minWidth: 0, gap: dp(2) },
  // A white disc on the grey key, the filled bin in the loss red (5.8:1 on white).
  removeKey: {
    width: REMOVE_KEY,
    height: REMOVE_KEY,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: REMOVE_KEY / 2,
    backgroundColor: light.sheet,
  },
  // The asset's mark, words and price, taking the row's room left of its remove key.
  assetInfo: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // Poppins SemiBold 16 (14.8:1 on the key); the line under it in the secondary ink (6.3:1).
  rowTitle: { ...typography.optionTitle, color: colors.textPrimary },
  rowDetail: { ...typography.newsMeta, color: colors.textSecondary },
  // The price now, tabular, in the primary ink (14.8:1 on the key); it never gives way to the name.
  // At most half the key, where a long figure shrinks a little to fit rather than being cut.
  priceBox: { flexShrink: 0, maxWidth: '50%', alignSelf: 'center' },
  price: { ...typography.rowFigure, color: colors.textPrimary },
  // The keys never shrink; the words beside them give way instead.
  actions: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // A round white key on the grey row (the same white-on-grey as the pills), the icon in the primary ink
  // (16.9:1 on white) or the loss red for removing (5.8:1).
  key: { width: KEY, height: KEY, alignItems: 'center', justifyContent: 'center', borderRadius: KEY / 2, backgroundColor: light.sheet },
  // A white pill on the grey key, 30 tall (42 to touch with its slop).
  pill: { minHeight: dp(30), flexShrink: 0, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: radii.pill, backgroundColor: light.sheet },
  pillText: { ...typography.chipLabel, color: colors.textPrimary },
  // The loss red on white, 5.8:1; the word says what it does.
  danger: { color: colors.negative },
  disabled: { opacity: 0.5 },
  // A problem in the loss red, 4.6:1 on the grey key, the words saying what it is.
  problem: { color: colors.negative },
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xxs },
  noticeText: { ...typography.newsMeta, flex: 1, color: colors.textSecondary },
  empty: { ...typography.bodyCompact, paddingVertical: spacing.sm, textAlign: 'center', color: colors.textSecondary },
  // Three slots of one row each, 8 apart; a slot holds its height whether it shows a key or nothing.
  slots: { gap: spacing.xs },
  slot: { minHeight: ROW, justifyContent: 'center' },
  emptyOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
