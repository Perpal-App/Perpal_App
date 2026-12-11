import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { AVATARS } from '@/components/brand/catAvatars';
import { MOOD_BANDS, bandTone, scaleColour, sentence } from '@/features/home/components/moodBands';
import type { FearGreedClassification } from '@/integrations/market-data/fearGreed';
import { light, motion, spacing, typography } from '@/theme/tokens';
import { textCap } from '@/theme/density';

// Drawn on a fixed 300 × 178 board that scales with the card's width (its height follows from its width).
const BOARD_W = 300;
const BOARD_H = 178;
const CX = 150;
const CY = 150;
const RADIUS = 122;
const STROKE = 26;
/** Slices the arc is drawn in, so its colour runs smoothly from band to band (no SVG gradient). */
const SLICES = 72;
/** The reading's key riding the arc at the needle's tip. */
const KNOB = 38;
const KNOB_RING = 3;
/**
 * The needle, drawn in the turning layer's own units (its side is the arc's diameter, the hub at its
 * centre): a sharp point that stops `NEEDLE_GAP` short of the key, so it points at the meter without
 * touching it, widening to `NEEDLE_HALF` either side at its root under the hub.
 */
const LAYER = RADIUS * 2;
const NEEDLE_TIP = KNOB / 2 + 12;
const NEEDLE_ROOT = RADIUS - 4;
const NEEDLE_HALF = 7;
/** The hub: Perpal's cat on a white disc, where the needle turns. */
const HUB = 52;
const HUB_RING = 4;
const Mascot = AVATARS[0];

/**
 * Fear & Greed's gauge, a meter: one thick, round-ended arc that runs red
 * through orange and yellow to green (the source's own scale), a sharp, bevelled graphite needle from
 * Perpal's cat at the hub pointing at the reading and stopping short of it, and the reading itself on a round key in its band's colour riding the arc at the
 * needle's tip, and today's band named once under the hub.
 *
 * The needle sweeps up from the scale's start to the reading on a soft spring each time the card opens:
 * the needle and its key are one layer turning about the hub, a transform on the UI thread, and the key's
 * figure turns back the other way so it always reads upright. Still under reduce motion.
 */
export function MoodGauge({ classification, value }: {
  readonly classification: FearGreedClassification;
  readonly value: number;
}) {
  const reduceMotion = useReducedMotion();
  const tone = bandTone(classification);
  const sweep = useSharedValue(reduceMotion ? value : 0);
  useEffect(() => {
    sweep.set(reduceMotion ? value : withSpring(value, motion.mood.knob));
  }, [reduceMotion, sweep, value]);
  const knobLayer = useAnimatedStyle(() => ({ transform: [{ rotate: `${(sweep.get() / 100) * 180}deg` }] }));
  // Centred on its point by translation, then turned back upright as the layer turns.
  const upright = useAnimatedStyle(() => ({
    transform: [{ translateX: -KNOB / 2 }, { translateY: -KNOB / 2 }, { rotate: `${-(sweep.get() / 100) * 180}deg` }],
  }));
  const slices = useMemo(() => arcSlices(), []);

  return (
    <View style={styles.root}>
    <View
      accessibilityLabel={`Fear and Greed index ${value} out of 100, ${classification}`}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: value, text: classification }}
      accessible
      style={styles.board}
    >
      <Svg height="100%" viewBox={`0 0 ${BOARD_W} ${BOARD_H}`} width="100%">
        {slices.map((slice) => (
          <Path d={slice.d} fill="none" key={slice.d} stroke={slice.color} strokeWidth={STROKE} />
        ))}
        {/* The round ends, in the scale's first and last colours. */}
        <Circle cx={CX - RADIUS} cy={CY} fill={MOOD_BANDS[0]!.tone.base} r={STROKE / 2} />
        <Circle cx={CX + RADIUS} cy={CY} fill={MOOD_BANDS[4]!.tone.base} r={STROKE / 2} />
      </Svg>
      {/* A square about the hub, so turning it swings the needle and its key along the arc. At 0° they
          point at the scale's start (the left end). Sized in percent of the board, so it scales with it. */}
      <Animated.View pointerEvents="none" style={[styles.knobLayer, knobLayer]}>
        <Svg height="100%" style={StyleSheet.absoluteFill} viewBox={`0 0 ${LAYER} ${LAYER}`} width="100%">
          {/* Two faces split along the needle's spine, lit from above as the 3D icons are: the upper face
              in the graphite's light step, the lower in its base, so it reads as a bevelled blade. */}
          <Path
            d={`M${NEEDLE_TIP} ${RADIUS}L${NEEDLE_ROOT} ${RADIUS - NEEDLE_HALF}Q${RADIUS + 6} ${RADIUS - NEEDLE_HALF} ${RADIUS + 6} ${RADIUS}Z`}
            fill={light.object3dInk.light}
          />
          <Path
            d={`M${NEEDLE_TIP} ${RADIUS}L${NEEDLE_ROOT} ${RADIUS + NEEDLE_HALF}Q${RADIUS + 6} ${RADIUS + NEEDLE_HALF} ${RADIUS + 6} ${RADIUS}Z`}
            fill={light.object3dInk.base}
          />
          {/* A soft shadow under the blade's lower edge, where it would fall on the card. */}
          <Path
            d={`M${NEEDLE_TIP + 6} ${RADIUS + 3}L${NEEDLE_ROOT} ${RADIUS + NEEDLE_HALF + 3}`}
            opacity={0.12}
            stroke={light.object3dInk.base}
            strokeLinecap="round"
            strokeWidth={3}
          />
        </Svg>
        <Animated.View style={[styles.knob, { backgroundColor: tone.deep }, upright]}>
          <Text maxFontSizeMultiplier={textCap(1.2)} style={styles.knobFigure}>{value}</Text>
        </Animated.View>
      </Animated.View>
      <View pointerEvents="none" style={styles.hub}>
        <Mascot size={HUB - HUB_RING * 2} />
      </View>
    </View>
      {/* Today's band, once, centred under the hub. */}
      <Text maxFontSizeMultiplier={textCap(1.3)} style={[styles.band, { color: tone.deep }]}>{sentence(classification)}</Text>
    </View>
  );
}

/** The arc from the left end (180°) to the right (0°) in short butt-ended slices, each its own colour. */
function arcSlices(): readonly { readonly d: string; readonly color: string }[] {
  const out: { d: string; color: string }[] = [];
  for (let i = 0; i < SLICES; i += 1) {
    // A hair of overlap so no seam shows between slices.
    const from = 180 - (180 * i) / SLICES + 0.4;
    const to = 180 - (180 * (i + 1)) / SLICES;
    const a = point(Math.min(180, from));
    const b = point(to);
    out.push({ d: `M${a.x} ${a.y}A${RADIUS} ${RADIUS} 0 0 1 ${b.x} ${b.y}`, color: scaleColour((i + 0.5) / SLICES) });
  }
  return out;
}

function point(degrees: number) {
  const angle = (degrees * Math.PI) / 180;
  return { x: CX + RADIUS * Math.cos(angle), y: CY - RADIUS * Math.sin(angle) };
}

const styles = StyleSheet.create({
  board: { width: '100%', aspectRatio: BOARD_W / BOARD_H },
  // The square spans the gauge's diameter, centred on its centre (150, 150 of 300 × 166).
  knobLayer: {
    position: 'absolute',
    left: `${((CX - RADIUS) / BOARD_W) * 100}%`,
    top: `${((CY - RADIUS) / BOARD_H) * 100}%`,
    width: `${((RADIUS * 2) / BOARD_W) * 100}%`,
    aspectRatio: 1,
  },
  // The reading's key, centred on the layer's left middle (the arc's centre line at the scale's start),
  // moved there by transform so nothing is laid out past the layer. White figure on the band's deep colour
  // (4.6:1 or more), on a white ring so it lifts off the arc.
  knob: {
    position: 'absolute',
    left: 0,
    top: '50%',
    width: KNOB,
    height: KNOB,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: KNOB / 2,
    borderWidth: KNOB_RING,
    borderColor: light.sheet,
  },
  knobFigure: { ...typography.moodFigure, color: light.textOnSolid },
  // Perpal's cat on a white disc over the needle's root, at the gauge's centre.
  hub: {
    position: 'absolute',
    left: `${(CX / BOARD_W) * 100}%`,
    top: `${(CY / BOARD_H) * 100}%`,
    width: HUB,
    height: HUB,
    transform: [{ translateX: -HUB / 2 }, { translateY: -HUB / 2 }],
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: HUB / 2,
    borderWidth: HUB_RING,
    borderColor: light.sheet,
    backgroundColor: light.sheet,
  },
  root: { alignItems: 'center', gap: spacing.xxs },
  // The band in its deep colour (4.6:1 or more on the card).
  band: { ...typography.moodBand, textAlign: 'center' },
});
