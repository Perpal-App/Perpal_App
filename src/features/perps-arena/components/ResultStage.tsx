import { useIsFocused } from 'expo-router';
import { useEffect, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, FadeIn, ZoomIn, cancelAnimation, useAnimatedStyle, useReducedMotion,
  useSharedValue, withDelay, withRepeat, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import type { AvatarProps } from '@/components/brand/catAvatars';
import { dp } from '@/theme/density';
import { light, motion, spacing } from '@/theme/tokens';

import { ArenaPlayer, StagePill } from './ArenaArt';
import { ArenaStage } from './ArenaStage';
import { GooeyWord } from './GooeyWord';

const WIN = motion.arena.win;
const ART_IN = motion.arena.artIn;
/** Your cat lands in the middle of the stage on the faces' landing spring. */
const FACE_IN = ZoomIn.springify().duration(ART_IN.duration).dampingRatio(ART_IN.dampingRatio);
/** The crown lands once the face has: after its entrance, as its lift begins. */
const CROWN_IN = ZoomIn.springify().duration(WIN.crownIn.duration).dampingRatio(WIN.crownIn.dampingRatio)
  .delay(ART_IN.duration + WIN.crownDelayMs);
const SAD_IN = ZoomIn.springify().duration(WIN.crownIn.duration).dampingRatio(0.7).delay(ART_IN.duration + WIN.crownDelayMs);
/** The big word stamps in with the crown: a win with the crown's bounce, anything else a firmer landing. */
const WORD_WIN = ZoomIn.springify().duration(WIN.crownIn.duration).dampingRatio(WIN.crownIn.dampingRatio)
  .delay(ART_IN.duration + WIN.crownDelayMs);
const WORD_IN = ZoomIn.springify().duration(WIN.crownIn.duration).dampingRatio(0.8).delay(ART_IN.duration);
const CALM_IN = FadeIn.duration(motion.valueFadeMs);

/** Your face alone on the stage, larger than in a face-off, since it is the scene's one subject. */
const FACE = dp(88);
/** The ringed face's whole width (the face and its 3 white ring each side). */
const SEAT = FACE + dp(6);
const CROWN = dp(52);
const SAD = dp(34);
const AURA_RING = dp(4);
const BOB = dp(3);
/** Coins and sparks thrown out of the winner, then falling a little as they fade. */
const GRAVITY = dp(36);
const COIN = dp(22);

type Particle = { readonly angle: number; readonly reach: number; readonly size: number; readonly spin: number; readonly coin: boolean };
/** Spread round the face, uneven so they scatter rather than form a ring; angles in radians (0 is right). */
const PARTICLES: readonly Particle[] = [
  { angle: -1.57, reach: dp(96), size: COIN, spin: 260, coin: true },
  { angle: -0.95, reach: dp(104), size: dp(14), spin: 90, coin: false },
  { angle: -0.42, reach: dp(92), size: COIN, spin: -220, coin: true },
  { angle: 0.18, reach: dp(110), size: dp(12), spin: 120, coin: false },
  { angle: 0.7, reach: dp(88), size: COIN, spin: 300, coin: true },
  { angle: 1.25, reach: dp(70), size: dp(10), spin: -90, coin: false },
  { angle: 1.9, reach: dp(70), size: COIN, spin: -260, coin: true },
  { angle: 2.45, reach: dp(90), size: dp(14), spin: 140, coin: false },
  { angle: 2.95, reach: dp(108), size: COIN, spin: 240, coin: true },
  { angle: -2.6, reach: dp(100), size: dp(12), spin: -120, coin: false },
  { angle: -2.1, reach: dp(92), size: COIN, spin: -300, coin: true },
];

type SeatState = ResultMood;

/** A four-point spark of white shine filling a `size` box, its sides curved in. */
function Spark({ size }: { readonly size: number }) {
  const s = size / 2;
  return (
    <Svg height={size} width={size}>
      <Path d={`M${s} 0Q${s} ${s} ${size} ${s}Q${s} ${s} ${s} ${size}Q${s} ${s} 0 ${s}Q${s} ${s} ${s} 0Z`} fill={light.arenaStage.ray} />
    </Svg>
  );
}

/** One coin or spark of the burst, on the burst's one clock: thrown out on an ease-out, falling as it fades. */
function Piece({ clock, particle }: { readonly clock: SharedValue<number>; readonly particle: Particle }) {
  const { angle, reach, size, spin, coin } = particle;
  const dx = Math.cos(angle) * reach;
  const dy = Math.sin(angle) * reach;
  // Each piece starts centred on the seat: its box is laid at the seat's centre and pulled back by half its size.
  const half = size / 2;
  const style = useAnimatedStyle(() => {
    const p = clock.get();
    const out = 1 - Math.pow(1 - p, 3);
    return {
      opacity: p <= 0 ? 0 : p < 0.65 ? 1 : Math.max(0, (1 - p) / 0.35),
      transform: [
        { translateX: dx * out - half },
        { translateY: dy * out + GRAVITY * p * p - half },
        { scale: p < 0.14 ? 0.4 + (p / 0.14) * 0.6 : 1 - 0.25 * p },
        { rotate: `${spin * p}deg` },
      ],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[styles.piece, { width: size, height: size }, style]}>
      {coin ? <Icon3D grounded name="coin" size={size} /> : <Spark size={size} />}
    </Animated.View>
  );
}

/**
 * Two gold rings rippling out of the winner's seat, half a beat apart: the power-up glow. A loop, so it
 * runs only while the screen is in front; none under reduce motion.
 */
function Aura() {
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const clock = useSharedValue(0);
  useEffect(() => {
    if (!focused || reduceMotion) return;
    clock.set(withDelay(ART_IN.duration, withRepeat(withTiming(1, { duration: WIN.auraMs, easing: Easing.linear }), -1, false)));
    return () => { cancelAnimation(clock); clock.set(0); };
  }, [clock, focused, reduceMotion]);
  if (reduceMotion) return null;
  return (
    <>
      <AuraRing clock={clock} phase={0} />
      <AuraRing clock={clock} phase={0.5} />
    </>
  );
}

function AuraRing({ clock, phase }: { readonly clock: SharedValue<number>; readonly phase: number }) {
  const style = useAnimatedStyle(() => {
    const t = clock.get();
    const p = t <= 0 ? 0 : (t + phase) % 1;
    return { opacity: t <= 0 ? 0 : 0.9 * (1 - p), transform: [{ scale: 1 + p * 0.9 }] };
  });
  return <Animated.View pointerEvents="none" style={[styles.aura, style]} />;
}

/**
 * Your seat on the result's stage. A win grows on a landing spring, wears a 3D crown that lands on it and
 * then bobs, ripples a gold aura, and throws out a burst of coins and sparks once; a loss settles a little
 * smaller with a sad face at its foot; a draw or a void round stays as it was. The entrance is on the outer
 * view, the lift's scale on the one inside it, so the two never share a transform.
 */
function Seat({ face, state }: {
  readonly face: ComponentType<AvatarProps>;
  readonly state: SeatState;
}) {
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const target = state === 'won' ? WIN.liftScale : state === 'lost' ? WIN.lostScale : 1;
  const lift = useSharedValue(reduceMotion ? target : 1);
  const burst = useSharedValue(0);
  const bob = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) {
      lift.set(target);
      return;
    }
    lift.set(withDelay(ART_IN.duration, withSpring(target, WIN.lift)));
    if (state === 'won') burst.set(withDelay(ART_IN.duration, withTiming(1, { duration: WIN.burstMs, easing: Easing.linear })));
  }, [burst, lift, reduceMotion, state, target]);
  useEffect(() => {
    if (state !== 'won' || !focused || reduceMotion) return;
    bob.set(withRepeat(withTiming(1, { duration: WIN.bobMs / 2, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => { cancelAnimation(bob); bob.set(0); };
  }, [bob, focused, reduceMotion, state]);
  const liftStyle = useAnimatedStyle(() => ({ transform: [{ scale: lift.get() }] }));
  const crownStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -BOB * bob.get() }, { rotate: '-10deg' }] }));
  return (
    <Animated.View entering={reduceMotion ? CALM_IN : FACE_IN} style={styles.seatSlot}>
      <Animated.View style={[styles.seat, liftStyle]}>
        {state === 'won' ? <Aura /> : null}
        <ArenaPlayer face={face} size={FACE} />
        {state === 'won' ? (
          <Animated.View entering={reduceMotion ? CALM_IN : CROWN_IN} style={styles.crown}>
            <Animated.View style={crownStyle}><Icon3D name="crown" size={CROWN} /></Animated.View>
          </Animated.View>
        ) : state === 'lost' ? (
          <Animated.View entering={reduceMotion ? CALM_IN : SAD_IN} style={styles.sad}>
            <Icon3D grounded name="sadFace" size={SAD} />
          </Animated.View>
        ) : null}
        {state === 'won' && !reduceMotion ? PARTICLES.map((particle, index) => (
          <Piece clock={burst} key={index} particle={particle} />
        )) : null}
      </Animated.View>
    </Animated.View>
  );
}

export type ResultMood = 'won' | 'lost' | 'even';

/** The big word for each result, from your side; a void round has no winner and says so. */
function shout(mood: ResultMood, voided: boolean): { readonly text: string; readonly face: string } {
  const stage = light.arenaStage;
  if (mood === 'won') return { text: 'Win', face: stage.shoutWin };
  if (mood === 'lost') return { text: 'Lose', face: stage.shoutLose };
  return { text: voided ? 'Void' : 'Draw', face: stage.shoutEven };
}

/**
 * The result's cover, from your side only: your cat alone in the middle of the Arena stage under how the round
 * ended, powered up on a win or deflated on a loss (see `Seat`), over the result in one big gooey word (`Win`,
 * `Lose`, `Draw`, `Void`). The opponent is not drawn: each player sees their own result. Decorative and hidden
 * from screen readers (the stage is); the card's cover names the result for them.
 */
export function ResultStage({ mood, tag, voided, you }: {
  readonly mood: ResultMood;
  readonly tag: string;
  readonly voided: boolean;
  readonly you: ComponentType<AvatarProps>;
}) {
  const reduceMotion = useReducedMotion();
  const word = shout(mood, voided);
  return (
    <ArenaStage>
      <View style={styles.scene}>
        <StagePill>{tag}</StagePill>
        <View style={styles.centre}>
          <Seat face={you} state={mood} />
          <Animated.View entering={reduceMotion ? CALM_IN : mood === 'won' ? WORD_WIN : WORD_IN}>
            <GooeyWord face={word.face} text={word.text} />
          </Animated.View>
        </View>
      </View>
    </ArenaStage>
  );
}

const styles = StyleSheet.create({
  // The stage's own layout: 8 in, the pill at the top centre and the scene centred in the space under it.
  scene: { flex: 1, padding: spacing.xs, gap: spacing.xxs },
  // The face, then the word under it, centred together; the crown's room above the face is kept clear.
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.xxs, paddingTop: CROWN * 0.5 },
  // Over the word, so the crown and the burst are never cut by it.
  seatSlot: { zIndex: 1 },
  seat: { width: SEAT, height: SEAT, alignItems: 'center', justifyContent: 'center' },
  // A gold ring the seat's size, scaled out from it (border width fixed; only scale and opacity move).
  aura: {
    position: 'absolute', width: SEAT, height: SEAT, borderRadius: SEAT / 2,
    borderWidth: AURA_RING, borderColor: light.arenaStage.gold,
  },
  // The crown sits on the face's top, tipped a little, overlapping the ring.
  crown: { position: 'absolute', top: -CROWN * 0.62, alignSelf: 'center' },
  sad: { position: 'absolute', right: -dp(4), bottom: -dp(4) },
  piece: { position: 'absolute', left: '50%', top: '50%' },
});
