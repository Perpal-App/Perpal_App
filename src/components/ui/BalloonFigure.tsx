import { useEffect, useId, useRef } from 'react';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, G, LinearGradient, Stop, Text as SvgText } from 'react-native-svg';

import { figureFonts } from '@/theme/fonts';
import { light, motion } from '@/theme/tokens';

/**
 * Inter Bold's advance widths with tabular figures (`tnum`), in font units (2048 to the em), read from
 * the bundled file. The figure's box is worked out from these before it is drawn, so it never measures,
 * never waits a frame, and keeps its width while the digits change.
 */
const UNITS_PER_EM = 2048;
const ADVANCE: Readonly<Record<string, number>> = {
  '0': 1324, '1': 1324, '2': 1324, '3': 1324, '4': 1324, '5': 1324, '6': 1324, '7': 1324, '8': 1324, '9': 1324,
  '.': 550, ',': 550, '%': 2080, '$': 1341, '+': 1324, '\u2212': 1324, '-': 1324, '<': 1324,
};
const FALLBACK_ADVANCE = 1300;
/** Inter's cap height and the dollar sign's overshoot above and below it, as shares of the size. */
const CAP = 0.727;
const OVER = 0.1;
const UNDER = 0.14;
/**
 * The rounded edge, the dropped side and the gap between letters, as shares of the size: a thin side and
 * a light rounding, with the letters spaced so each stays its own shape and none run together.
 */
const PUFF = 0.03;
const SIDE = 0.045;
const TRACK = 0.045;

export type BalloonTone = 'up' | 'down';
/** The least a figure is shrunk to fit its room. */
const MIN_FIT = 0.6;

/** The width a figure's balloon takes at `size`, from Inter Bold's tabular advances. */
export function balloonWidth(text: string, size: number): number {
  const characters = [...text];
  const pad = (size * PUFF) / 2 + 1;
  return Math.ceil(
    characters.reduce((sum, character) => sum + (ADVANCE[character] ?? FALLBACK_ADVANCE), 0) * (size / UNITS_PER_EM)
      + size * TRACK * Math.max(characters.length - 1, 0) + pad * 2,
  );
}

/**
 * A figure drawn as a shiny 3D balloon, lit the way the 3D icons are (`Object3D`): the side in the deep
 * colour dropped a little under it, the face shading from a light top to the base colour with a lightly
 * rounded edge, and a soft white gloss across its upper half. Inter Bold with tabular figures, the
 * letters spaced so none merge.
 *
 * When the figure changes it gives a small balloon bounce (a squash and a stretch on a soft spring), at
 * most once per `motion.balloon.minGapMs` so a fast feed does not keep it wobbling. Transform only, on the
 * UI thread; nothing on first paint or under reduce motion. Decorative for assistive tech: the element
 * around it carries the figure as its label.
 */
export function BalloonFigure({ maxWidth, size: designedSize, text, tone }: {
  /** The room it has. A long figure is drawn smaller to fit it (never under 60% of `size`). */
  readonly maxWidth?: number | undefined;
  readonly size: number;
  readonly text: string;
  readonly tone: BalloonTone;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const colors = light.balloon[tone];
  const full = balloonWidth(text, designedSize);
  // The box is worked out from the font's advances, so the fit is exact and needs no measuring pass.
  const size = maxWidth !== undefined && maxWidth > 0 && full > maxWidth
    ? Math.max(designedSize * MIN_FIT, designedSize * (maxWidth / full))
    : designedSize;
  const puff = size * PUFF;
  const side = size * SIDE;
  const track = size * TRACK;
  const pad = puff / 2 + 1;
  const width = balloonWidth(text, size);
  const top = pad + size * OVER;
  const baseline = top + size * CAP;
  const height = Math.ceil(baseline + size * UNDER + side + pad);
  const bounce = useBounce(text);


  const glyphs = (paint: string, stroke: string | null) => (
    <SvgText
      fill={paint}
      fontFamily={figureFonts.bold}
      fontFeatureSettings="'tnum'"
      fontSize={size}
      letterSpacing={track}
      {...(stroke === null ? {} : { stroke, strokeLinejoin: 'round' as const, strokeWidth: puff })}
      x={pad}
      y={baseline}
    >
      {text}
    </SvgText>
  );

  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ width, height }, bounce]}>
      <Svg height={height} width={width}>
        <Defs>
          <LinearGradient gradientUnits="userSpaceOnUse" id={`${uid}f`} x1="0" x2="0" y1={top} y2={baseline}>
            <Stop offset={0} stopColor={colors.light} />
            <Stop offset={0.62} stopColor={colors.base} />
            <Stop offset={1} stopColor={colors.base} />
          </LinearGradient>
          <LinearGradient gradientUnits="userSpaceOnUse" id={`${uid}g`} x1="0" x2="0" y1={top} y2={top + size * CAP * 0.58}>
            <Stop offset={0} stopColor="#FFFFFF" stopOpacity={0.45} />
            <Stop offset={1} stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        {/* The side: the letters in the deep colour, dropped a little. */}
        <G transform={`translate(0 ${side})`}>{glyphs(colors.deep, null)}</G>
        {/* The face, puffed out by a round-joined edge in its own gradient. */}
        {glyphs(`url(#${uid}f)`, `url(#${uid}f)`)}
        {/* The gloss across the upper half, the balloon's shine. */}
        {glyphs(`url(#${uid}g)`, null)}
      </Svg>
    </Animated.View>
  );
}

/** The balloon's bounce on a changed figure, throttled; none on first paint or under reduce motion. */
function useBounce(text: string) {
  const reduceMotion = useReducedMotion();
  const squash = useSharedValue(0);
  const last = useRef({ text, atMs: 0 });
  useEffect(() => {
    const before = last.current;
    if (before.text === text) return;
    const now = Date.now();
    const due = now - before.atMs >= motion.balloon.minGapMs;
    last.current = { text, atMs: due ? now : before.atMs };
    if (reduceMotion || !due) return;
    squash.set(withSequence(
      withTiming(1, { duration: motion.balloon.squashMs }),
      withSpring(0, motion.balloon.settle),
    ));
  }, [reduceMotion, squash, text]);
  return useAnimatedStyle(() => {
    const amount = squash.get() * motion.balloon.squash;
    return { transform: [{ scaleX: 1 + amount * 0.6 }, { scaleY: 1 - amount }] };
  });
}
