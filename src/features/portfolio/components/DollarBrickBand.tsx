import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useId, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  FeGaussianBlur,
  Filter,
  G,
  LinearGradient as SvgLinearGradient,
  Mask,
  Path,
  Pattern,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

import { light, motion } from '@/theme/tokens';

/** One note, and the mortar between notes, in points. */
const NOTE_WIDTH = 46;
const NOTE_HEIGHT = 22;
const GAP = 6;
/**
 * How strongly the wall shows: bright, at 80%, a touch of the graphite card through it. Text is never
 * set on it; the balance sits on its own plate (`PortfolioSummaryCard`).
 */
const WALL_OPACITY = 0.8;
/** A subtle blur on the wall, so the notes sit back behind the balance instead of competing with it. */
const WALL_BLUR = 1;
/**
 * The frosted blur behind the balance and the buttons, the way content goes soft under an iOS tab bar:
 * a much stronger blur of the same wall, shown only behind them and fading out at every edge (a
 * progressive blur, no hard line, no tint, no container).
 */
const FOCUS_BLUR = 7;
const FOCUS_BLEED = 22;

/** Where the balance and the buttons sit on the card, from its top, in points. */
export type WallFocus = {
  readonly figureTop: number;
  readonly figureHeight: number;
  readonly buttonsTop: number;
  readonly buttonsHeight: number;
};
/** The sweeping band of light: its width as a share of the card, and its slant. */
const SWEEP_SHARE = 0.38;
const SWEEP_SLANT = '18deg';

/** The note's dropped side, its corner, and the inset of its engraved border. */
const SIDE = 1.6;
const CORNER = 5;
const BORDER_INSET = 3;
const SEAL = 6.2;

const NOTE = light.dollarNote;
/** The dollar sign in the seal: one S with its bar, on the 24 grid, drawn at the seal's size. */
const DOLLAR_S = 'M16.6 7.4c-.9-1.5-2.6-2.4-4.7-2.4-2.8 0-4.7 1.5-4.7 3.5 0 5 9.7 2.7 9.7 7.5 0 2.1-2 3.6-5 3.6-2.2 0-4.1-.9-5-2.6';
const DOLLAR_BAR = 'M12 2.6v18.8';

/**
 * Green dollar notes laid like a brick wall across the whole balance card, as its wallpaper: each course
 * offset by half a note from the one above, as bricks are. Each note is drawn the way the game icons are lit, a
 * flat money-green face on a deeper side dropped under it, an engraved border and corner dots in pale
 * green, and a deep green seal with a white dollar sign.
 *
 * The wall is softly blurred so it sits back behind the balance, and given `focus` it frosts behind the
 * balance and the buttons the way content softens under an iOS tab bar: a progressive blur that fades
 * out at every edge, no line and no tint. The card shines over it: a gloss
 * down from the top edge and a band of light that sweeps across every few seconds.
 *
 * One SVG pattern tiles the card, so it costs one drawing at any size and never moves. It is the card's
 * bottom layer, whole: the balance above it is embossed and its label carries a graphite drop, so they hold
 * on the notes without anything cut out behind them. Decorative.
 */
export function DollarBrickBand({ focus }: { readonly focus?: WallFocus }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const course = NOTE_HEIGHT + GAP;
  const pitch = NOTE_WIDTH + GAP;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={styles.band}
    >
      <Svg height="100%" width="100%">
        <Defs>
          <Filter height="120%" id={`${uid}soft`} width="120%" x="-10%" y="-10%">
            <FeGaussianBlur stdDeviation={WALL_BLUR} />
          </Filter>
          <Filter height="140%" id={`${uid}frost`} width="140%" x="-20%" y="-20%">
            <FeGaussianBlur stdDeviation={FOCUS_BLUR} />
          </Filter>
          {focus === undefined ? null : (
            <>
              <RadialGradient cx="50%" cy="50%" id={`${uid}figureFade`} r="50%">
                <Stop offset={0} stopColor="#FFFFFF" stopOpacity={1} />
                <Stop offset={0.6} stopColor="#FFFFFF" stopOpacity={1} />
                <Stop offset={1} stopColor="#FFFFFF" stopOpacity={0} />
              </RadialGradient>
              <SvgLinearGradient
                gradientUnits="userSpaceOnUse"
                id={`${uid}buttonsFade`}
                x1="0"
                x2="0"
                y1={focus.buttonsTop - FOCUS_BLEED}
                y2={focus.buttonsTop + focus.buttonsHeight + FOCUS_BLEED}
              >
                <Stop offset={0} stopColor="#FFFFFF" stopOpacity={0} />
                <Stop offset={0.35} stopColor="#FFFFFF" stopOpacity={1} />
                <Stop offset={0.8} stopColor="#FFFFFF" stopOpacity={1} />
                <Stop offset={1} stopColor="#FFFFFF" stopOpacity={0} />
              </SvgLinearGradient>
              {/* White shows the frosted copy: an oval behind the balance, a band behind the buttons. */}
              <Mask height="100%" id={`${uid}focus`} maskUnits="userSpaceOnUse" width="100%" x={0} y={0}>
                <Ellipse
                  cx="50%"
                  cy={focus.figureTop + focus.figureHeight / 2}
                  fill={`url(#${uid}figureFade)`}
                  rx="44%"
                  ry={focus.figureHeight / 2 + FOCUS_BLEED}
                />
                <Rect
                  fill={`url(#${uid}buttonsFade)`}
                  height={focus.buttonsHeight + FOCUS_BLEED * 2}
                  width="100%"
                  x={0}
                  y={focus.buttonsTop - FOCUS_BLEED}
                />
              </Mask>
            </>
          )}
          <Pattern
            height={course * 2}
            id={`${uid}wall`}
            patternUnits="userSpaceOnUse"
            width={pitch}
            x={0}
            y={0}
          >
            <Note x={GAP / 2} y={GAP / 2} />
            {/* The second course, half a note along: its two halves meet across the tile's edge. */}
            <Note x={GAP / 2 - pitch / 2} y={course + GAP / 2} />
            <Note x={GAP / 2 + pitch / 2} y={course + GAP / 2} />
          </Pattern>
        </Defs>
        <Rect
          fill={`url(#${uid}wall)`}
          filter={`url(#${uid}soft)`}
          height="100%"
          opacity={WALL_OPACITY}
          width="100%"
          x={0}
          y={0}
        />
        {focus === undefined ? null : (
          <G mask={`url(#${uid}focus)`}>
            <Rect
              fill={`url(#${uid}wall)`}
              filter={`url(#${uid}frost)`}
              height="100%"
              opacity={WALL_OPACITY}
              width="100%"
              x={0}
              y={0}
            />
          </G>
        )}
      </Svg>
      {/* The shine: a gloss down from the top edge, and a band of light that sweeps across now and then. */}
      <LinearGradient colors={light.cardShine.gloss} end={{ x: 0.5, y: 0.55 }} start={{ x: 0.5, y: 0 }} style={StyleSheet.absoluteFill} />
      <ShineSweep />
    </View>
  );
}

/**
 * A soft slanted band of light crossing the card, resting, and crossing again: the card's shine. The card
 * is measured once, then the band only moves (transform on the UI thread). Absent under reduce motion.
 */
function ShineSweep() {
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion || width === 0) return;
    progress.set(0);
    progress.set(withRepeat(
      withDelay(
        motion.balanceShine.restMs,
        withTiming(1, { duration: motion.balanceShine.sweepMs, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    ));
    return () => cancelAnimation(progress);
  }, [progress, reduceMotion, width]);
  const band = width * SWEEP_SHARE;
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: -band * 1.5 + progress.get() * (width + band * 2) }, { rotate: SWEEP_SLANT }],
  }));
  return (
    <View onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)} style={StyleSheet.absoluteFill}>
      {reduceMotion || width === 0 ? null : (
        <Animated.View style={[styles.sweep, { width: band }, style]}>
          <LinearGradient colors={light.cardShine.sweep} end={{ x: 1, y: 0.5 }} start={{ x: 0, y: 0.5 }} style={StyleSheet.absoluteFill} />
        </Animated.View>
      )}
    </View>
  );
}

/** One dollar note with its top-left corner at (`x`, `y`). */
function Note({ x, y }: { readonly x: number; readonly y: number }) {
  const centreX = NOTE_WIDTH / 2;
  const centreY = NOTE_HEIGHT / 2;
  const markScale = (SEAL * 2 - 2.4) / 24;
  const dot = (cx: number, cy: number) => <Circle cx={cx} cy={cy} fill={NOTE.engraving} key={`${cx}-${cy}`} r={1.3} />;
  return (
    <G transform={`translate(${x} ${y})`}>
      <Rect fill={NOTE.side} height={NOTE_HEIGHT} rx={CORNER} width={NOTE_WIDTH} y={SIDE} />
      <Rect fill={NOTE.face} height={NOTE_HEIGHT} rx={CORNER} width={NOTE_WIDTH} />
      <Rect
        fill="none"
        height={NOTE_HEIGHT - BORDER_INSET * 2}
        opacity={0.6}
        rx={CORNER - 2}
        stroke={NOTE.engraving}
        strokeWidth={1}
        width={NOTE_WIDTH - BORDER_INSET * 2}
        x={BORDER_INSET}
        y={BORDER_INSET}
      />
      {dot(8, centreY)}
      {dot(NOTE_WIDTH - 8, centreY)}
      <Circle cx={centreX} cy={centreY} fill={NOTE.seal} r={SEAL} />
      <G transform={`translate(${centreX - 12 * markScale} ${centreY - 12 * markScale}) scale(${markScale})`}>
        <Path d={DOLLAR_S} fill="none" stroke={NOTE.mark} strokeLinecap="round" strokeLinejoin="round" strokeWidth={3.6} />
        <Path d={DOLLAR_BAR} fill="none" stroke={NOTE.mark} strokeLinecap="round" strokeWidth={3.6} />
      </G>
    </G>
  );
}

const styles = StyleSheet.create({
  band: { ...StyleSheet.absoluteFill },
  // Taller than the card, so the slanted band still spans it top to bottom.
  sweep: { position: 'absolute', top: '-40%', bottom: '-40%', left: 0 },
});
