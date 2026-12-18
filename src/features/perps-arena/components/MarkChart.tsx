import { memo, useDeferredValue, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatPerpPrice } from '@/domain/money/amount';
import { MarketPriceChart } from '@/features/trade/arena';
import { ARENA_MARKET, type GameView, type LiveCandle } from '@/integrations/perps-arena/game';
import { dp, interfaceType, light, spacing, typography } from '@/theme/tokens';

import { arenaCandles, chartCandle } from '../markSeries';

const ticks: never[] = [];
const fixed = () => undefined;

type Props = { game: GameView; countdown: number; live: boolean; waiting: string; children?: ReactNode };

function sameBars(a: LiveCandle[] | undefined, b: LiveCandle[] | undefined) {
  if (a === b && a?.length) return true;
  return !!a?.length && a.length === b?.length && a.every((bar, i) => {
    const other = b[i]!;
    return bar.timeMs === other.timeMs && bar.open === other.open && bar.close === other.close &&
      bar.high === other.high && bar.low === other.low;
  });
}

// Keep the Market Details renderer mounted beneath the final count. At zero no fetch,
// layout measurement or chart reveal has to finish before the live candles are visible.
const Candles = memo(function Candles({ game, live }: Pick<Props, 'game' | 'live'>) {
  const bars = arenaCandles(game);
  const last = bars.at(-1);
  if (!last) return null;
  const candles = bars.map(chartCandle);
  return (
    <MarketPriceChart
      fixedSeconds
      candles={candles}
      liveAt={last.timeMs}
      livePrice={live ? candles.at(-1)!.close : null}
      livePriceText={live ? formatPerpPrice({ baseUnits: BigInt(last.close), decimals: 6 }) : null}
      liveTicks={ticks}
      mode="candle"
      range="LIVE"
      status="ready"
      title={(game.market ?? ARENA_MARKET) + '-PERP'}
      onModeChange={fixed}
      onRangeChange={fixed}
    />
  );
}, (a, b) => a.live === b.live && a.game.market === b.game.market && sameBars(a.game.candles, b.game.candles));

export const MarkChart = memo(function MarkChart({ game, countdown, live, waiting, children }: Props) {
  // Candle layout may yield to gestures. The clock, score and order gate never do.
  const deferred = useDeferredValue(game);
  const ready = !!(game.candles?.length || game.prices.length);
  const chart = deferred.candles?.length || deferred.prices.length ? deferred : game;
  const finalCount = countdown > 0 && countdown <= 3;
  const hidden = !!children || finalCount || game.startsAt === null;
  return (
    <View style={styles.plot}>
      {ready && (
        <View accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
          pointerEvents={hidden ? 'none' : 'auto'} style={[hidden && styles.hidden, !!children && StyleSheet.absoluteFill]}>
          <Candles game={chart} live={live} />
        </View>
      )}
      {children ?? ((hidden || !ready) && (
        <View style={styles.overlay} accessibilityLiveRegion="polite">
          {finalCount ? (
            <Text style={styles.digit}>{countdown}</Text>
          ) : countdown > 0 ? (
            <>
              <Text style={styles.title}>Set up your trade</Text>
              <Text style={styles.note}>Choose your margin and leverage below.</Text>
            </>
          ) : <Text style={styles.note}>{waiting}</Text>}
        </View>
      ))}
    </View>
  );
}, (a, b) => a.children === b.children && a.live === b.live && a.countdown === b.countdown && a.waiting === b.waiting &&
  a.game.startsAt === b.game.startsAt && a.game.market === b.game.market &&
  (a.game === b.game || sameBars(a.game.candles, b.game.candles)));

const styles = StyleSheet.create({
  plot: { minHeight: dp(280), justifyContent: 'center' },
  hidden: { opacity: 0 },
  overlay: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center', gap: spacing.xs },
  digit: { ...typography.balance, fontVariant: ['tabular-nums'], color: light.link },
  title: { ...typography.cardHeading, color: light.text, textAlign: 'center' },
  note: { ...interfaceType.body, color: light.textSecondary, textAlign: 'center' },
});
