import { useIsFocused } from 'expo-router';
import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatPerpPrice } from '@/domain/money/amount';
import { MarketPriceChart } from '@/features/trade/arena';
import { ARENA_MARKET, type GameView, type LiveCandle } from '@/integrations/perps-arena/game';
import { useAppActive } from '@/navigation/useAppActive';
import { dp, interfaceType, light, spacing, typography } from '@/theme/tokens';

import { arenaCandles } from '../markSeries';

const noHistory: never[] = [];
const fixed = () => undefined;

type Props = { game: GameView; countdown: number; live: boolean; waiting: string; children?: ReactNode };

function sameMarks(a: LiveCandle[] | undefined, b: LiveCandle[] | undefined) {
  if (a === b && a?.length) return true;
  return !!a?.length && a.length === b?.length && a.every((bar, i) => {
    const other = b[i]!;
    return bar.timeMs === other.timeMs && bar.close === other.close;
  });
}

// Measure the canvas even before the first mark. The picker only covers it, so
// uncovering the line at zero never depends on another poll or a chart reveal.
type LineProps = Pick<Props, 'game' | 'live'> & { paused: boolean };

const PriceLine = memo(function PriceLine({ game, live, paused }: LineProps) {
  const marks = arenaCandles(game);
  const last = marks.at(-1);
  const ticks = marks.map(({ timeMs, close }) => ({ t: timeMs, v: Number(close) / 1e6 }));
  return (
    <MarketPriceChart
      fixedSeconds
      paused={paused}
      candles={noHistory}
      liveAt={last?.timeMs ?? 0}
      livePrice={live ? ticks.at(-1)?.v ?? null : null}
      livePriceText={live && last ? formatPerpPrice({ baseUnits: BigInt(last.close), decimals: 6 }) : null}
      liveTicks={ticks}
      mode="line"
      range="LIVE"
      status="ready"
      title={(game.market ?? ARENA_MARKET) + '-PERP'}
      onModeChange={fixed}
      onRangeChange={fixed}
    />
  );
}, (a, b) => a.live === b.live && a.paused === b.paused && a.game.market === b.game.market &&
  sameMarks(a.game.candles, b.game.candles));

export const MarkChart = memo(function MarkChart({ game, countdown, live, waiting, children }: Props) {
  const focused = useIsFocused();
  const active = useAppActive();
  const ready = !!(game.candles?.length || (game.startsAt !== null && game.prices.length));
  const finalCount = countdown > 0 && countdown <= 3;
  const hidden = !ready || !!children || finalCount || game.startsAt === null;
  return (
    <View style={styles.plot}>
      <View accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
        pointerEvents={hidden ? 'none' : 'auto'} style={[hidden && styles.hidden, !!children && StyleSheet.absoluteFill]}>
        <PriceLine game={game} live={live} paused={hidden || !focused || !active} />
      </View>
      {children ?? (hidden && (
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
  (a.game === b.game || sameMarks(a.game.candles, b.game.candles)));

const styles = StyleSheet.create({
  plot: { minHeight: dp(280), justifyContent: 'center' },
  hidden: { opacity: 0 },
  overlay: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center', gap: spacing.xs },
  digit: { ...typography.balance, fontVariant: ['tabular-nums'], color: light.link },
  title: { ...typography.cardHeading, color: light.text, textAlign: 'center' },
  note: { ...interfaceType.body, color: light.textSecondary, textAlign: 'center' },
});
