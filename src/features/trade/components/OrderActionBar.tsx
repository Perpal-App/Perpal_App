import { useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { ActionCard } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ProgressiveBlur } from '@/components/ui/ProgressiveBlur';
import { readAppConfig, type AppConfigResult } from '@/config/appConfig';
import { PhoenixOrderTicket } from '@/features/trade/components/orderTicket/PhoenixOrderTicket';
import { PhoenixProtectionHost } from '@/features/trade/components/PhoenixProtectionHost';
import { MarketMarkContext, useLiveMarkPrice } from '@/features/trade/hooks/useLiveMarkPrice';
import { usePageMoving } from '@/navigation/tabs/pageScrollState';
import type { PhoenixOrderSide } from '@/integrations/perps/phoenix/phoenixOrder';
import {
  isPhoenixPriceCurrent,
  selectCurrentPhoenixSnapshot,
  type PhoenixMarket,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import { colors, layout, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/**
 * How long after the bar appears it declines to act: the second touch of an impatient double-tap on a
 * markets row lands exactly where these buttons are on the screen it opens.
 */
const ARM_DELAY_MS = 350;
/** Height of the two actions: the raised button's 52 face on its 4 lip. */
const BAR_HEIGHT = dp(56);
const BLUR_RUN_UP = spacing.xl;
const BAR_BASE_PAD = spacing.xs;

/**
 * Vertical space the floating bar occupies. Screens that mount it as an overlay add this to their
 * content's bottom padding, so the last row clears the buttons instead of ending underneath them.
 */
export const ORDER_BAR_CLEARANCE = BLUR_RUN_UP + BAR_HEIGHT + BAR_BASE_PAD;

/** Opens the order ticket on a side. Stable for the host's life, so the bar never re-renders for it. */
const OpenTicketContext = createContext<((side: PhoenixOrderSide) => void) | null>(null);

/** Why no order can be placed on this market right now, or `null` when one can. */
function orderBlocked(config: AppConfigResult, market: PhoenixMarket, snapshot: PhoenixMarketSnapshot | null): string | null {
  if (!config.ok) return 'Market configuration unavailable';
  if (!market.tradingAvailable) return 'Trading is unavailable';
  return snapshot === null || !isPhoenixPriceCurrent(snapshot) ? 'Waiting for a current Phoenix mark' : null;
}

/**
 * The screen's order ticket: the app's floating action card, the same object as Swap, Send and
 * Receive, so it rises on the same iOS spring, glides to new heights on the card curve, drags down to
 * close, and cannot be dismissed while an order is being signed.
 *
 * Mounted at the screen's root around its content, because the card covers the whole screen. Opening
 * it changes only this component's state: the screen it wraps arrives as `children` with the same
 * identity, so React skips it and nothing behind the card re-renders. The ticket mounts on open and
 * unmounts once the card has left, so a closed ticket costs nothing.
 */
export function OrderTicketHost({
  children,
  market,
  snapshot,
}: {
  readonly children: ReactNode;
  readonly market: PhoenixMarket;
  readonly snapshot: PhoenixMarketSnapshot | null;
}) {
  const config = readAppConfig();
  const router = useRouter();
  const streamed = useLiveMarkPrice(config.ok ? config.value.perps.phoenixApiOrigin : '', market.venueRef);
  const current = selectCurrentPhoenixSnapshot(market.venueRef, streamed.snapshot, snapshot);
  const lastMark = useRef<PhoenixMarketSnapshot | null>(null);
  useLayoutEffect(() => {
    if (current !== null) lastMark.current = current;
  }, [current]);
  const previous = lastMark.current;
  const ticketMark = useMemo(() => current ?? (previous?.venueRef === market.venueRef
    ? { ...previous, priceStale: true } : null), [current, market.venueRef, previous]);
  const mark = useMemo(() => ({ snapshot: current, ticks: streamed.ticks }), [current, streamed.ticks]);
  const [side, setSide] = useState<PhoenixOrderSide | null>(null);
  // Kept through the exit, so the ticket does not blank while the card leaves.
  const shownSide = useRetainedValue(side);
  if (side !== null && (!config.ok || !market.tradingAvailable)) setSide(null);
  const close = useCallback(() => setSide(null), []);
  const requestFunding = useCallback(() => {
    setSide(null);
    router.navigate({ params: { funds: 'receive', at: String(Date.now()) }, pathname: '/(tabs)/portfolio' });
  }, [router]);

  return (
    <OpenTicketContext.Provider value={setSide}>
      <MarketMarkContext.Provider value={mark}>
        <PhoenixProtectionHost>
          {children}
          <ActionCard accessibilityLabel={`${market.baseAsset}-USD order`} onClose={close} visible={side !== null}>
            {/* Keyed by side, so the other side is always a fresh ticket, never this one with its side
                swapped under a plan priced for the first. */}
            {shownSide !== null && ticketMark !== null && config.ok ? (
              <PhoenixOrderTicket
                key={`${market.venueRef}:${shownSide}`}
                apiOrigin={config.value.perps.phoenixApiOrigin}
                centralState={config.value.perps.phoenixCentralState}
                market={market}
                onRequestFunding={requestFunding}
                programId={config.value.perps.phoenixProgramId}
                rpcUrl={config.value.api.rpcUrl}
                side={shownSide}
                snapshot={ticketMark}
                usdcMint={config.value.perps.usdcMint}
                vault={config.value.perps.phoenixVault}
              />
            ) : null}
          </ActionCard>
        </PhoenixProtectionHost>
      </MarketMarkContext.Provider>
    </OpenTicketContext.Provider>
  );
}

/**
 * The app's only way into an order: Buy / Long and Sell / Short, floating over the foot of the screen on
 * a progressive blur. Each opens the ticket on its side (`OrderTicketHost`); the side is fixed for the
 * ticket's life. A touch that looks accidental (just after the screen opened, or while the page is still
 * moving under the finger) does nothing.
 */
export function OrderActionBar({ market }: { readonly market: PhoenixMarket }) {
  const openTicket = useContext(OpenTicketContext);
  const { snapshot } = useContext(MarketMarkContext);
  const moving = usePageMoving();
  const armedAt = useRef(Date.now() + ARM_DELAY_MS);
  const blocked = orderBlocked(readAppConfig(), market, snapshot);
  const open = (side: PhoenixOrderSide) => {
    if (openTicket === null || Date.now() < armedAt.current || moving.value) return;
    openTicket(side);
  };

  return (
    <View pointerEvents="box-none" style={styles.bar}>
      {/* Not a container: thickest under the actions and gone by the top of the band, takes no touches. */}
      <ProgressiveBlur direction="bottom" style={StyleSheet.absoluteFill} />
      {blocked === null ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.blocked}>{blocked}</Text>
      )}
      <View style={styles.actions}>
        <ChunkyButton
          accessibilityHint="Opens the order ticket on this side"
          disabled={blocked !== null}
          label="Buy / Long"
          onPress={() => open('long')}
          style={styles.action}
          variant="green"
        />
        <ChunkyButton
          accessibilityHint="Opens the order ticket on this side"
          disabled={blocked !== null}
          label="Sell / Short"
          onPress={() => open('short')}
          style={styles.action}
          variant="red"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    gap: spacing.xs,
    paddingHorizontal: layout.screenPadding,
    paddingTop: BLUR_RUN_UP,
    paddingBottom: BAR_BASE_PAD,
  },
  blocked: { ...typography.caption, color: colors.textMuted },
  actions: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 1 },
});
