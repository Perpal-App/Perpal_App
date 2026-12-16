import { useIsFocused } from 'expo-router';
import { memo, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming, type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, Path, RadialGradient, Stop } from 'react-native-svg';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { FitText } from '@/components/ui/FitText';
import { LoopCarousel } from '@/features/home/public';
import { dp, textCap } from '@/theme/density';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

import { ArenaPlayer, GoldVs, arenaFace } from './ArenaArt';

/** Each banner's face: a raised button colour, white lettering on it (violet 5.30, blue 4.94, green 4.70:1). */
type Tone = { readonly face: string; readonly lip: string; readonly label: string };
type Banner = {
  readonly id: string;
  readonly tone: Tone;
  readonly scene: 'battle' | 'clock' | 'crown';
  readonly title: string;
  /** The facts, given to screen readers with the headline; the card itself shows only the headline. */
  readonly facts: readonly string[];
};

const FACE = dp(64);
/** The crossed swords behind the face-off: wide enough that the points rise above the badge and the hilts show under it. */
const SWORDS = dp(88);
/** The scene's band, tall enough for the crowned cat, so every headline starts level. */
const SCENE_HEIGHT = dp(100);
/** The contact shadow under each scene: as wide as what stands on it, a shallow ellipse. */
const SHADOW_WIDTH: Record<'battle' | 'clock' | 'crown', number> = { battle: dp(196), clock: dp(92), crown: dp(176) };
const SHADOW_HEIGHT = dp(18);
const BADGE = dp(34);
const BADGE_DISC = BADGE + dp(6);
const CROWN = dp(38);
const COINS = dp(44);
const LIP = dp(4);
const RAYS = 8;

/**
 * The rules of the game as three battle cards: the battle, the round, and the prize. Every fact is the Arena's
 * own (the market, the paper funds, the round's length, entries and leverage, and the payout rule the stake
 * approval states); none is a live figure, so none can go stale.
 */
function banners(network: string | null): readonly Banner[] {
  return [
    {
      id: 'battle', tone: light.button.violet, scene: 'battle', title: 'Perps battle',
      facts: network === null ? ['PvP', 'SOL-PERP'] : ['PvP', 'SOL-PERP', network],
    },
    { id: 'round', tone: light.button.blue, scene: 'clock', title: '30-second battle', facts: ['Higher balance wins', '3 entries', '50× paper leverage'] },
    { id: 'prize', tone: light.button.green, scene: 'crown', title: 'Winner takes both', facts: ['Top balance wins', 'Ties refund'] },
  ];
}

/**
 * The banner's hero: Perpal's cats on a soft contact shadow in the banner's deeper step. A face-off with the gold
 * VS badge, a cat with the round's 30-second stopwatch (on a white disc, so the sky clock never sinks into the blue),
 * and the crowned winner between two coin stacks.
 */
function Scene({ scene, tone }: { readonly scene: Banner['scene']; readonly tone: Tone }) {
  let cast: ReactNode;
  if (scene === 'battle') {
    cast = (
      <View style={styles.row}>
        {/* Crossed behind the badge, as an arcade poster has them: the cross on the VS, the hilts below it. */}
        <View style={styles.swords}><Icon3D grounded name="swords" size={SWORDS} /></View>
        <ArenaPlayer face={arenaFace(0)} size={FACE} />
        <View style={styles.vs}><GoldVs compact /></View>
        <ArenaPlayer face={arenaFace(5)} size={FACE} />
      </View>
    );
  } else if (scene === 'clock') {
    cast = (
      <View>
        <ArenaPlayer face={arenaFace(3)} size={FACE} />
        <View style={styles.badge}><Icon3D grounded name="stopwatch" size={BADGE} /></View>
      </View>
    );
  } else {
    cast = (
      <View style={styles.row}>
        <Icon3D grounded name="coinPair" size={COINS} />
        <View style={styles.crowned}>
          <View style={styles.crown}><Icon3D grounded name="crown" size={CROWN} /></View>
          <ArenaPlayer face={arenaFace(8)} size={FACE} />
        </View>
        <View style={styles.mirror}><Icon3D grounded name="coinPair" size={COINS} /></View>
      </View>
    );
  }
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.scene}>
      <ContactShadow color={tone.lip} width={SHADOW_WIDTH[scene]} />
      <View style={styles.cast}>{cast}</View>
    </View>
  );
}

/**
 * A soft contact shadow, as the 3D icons have: an ellipse in the banner's own deeper step (its lip), densest at
 * the middle and fading to zero at the edge, so the cats rest on the face without a hard bar under them.
 * Drawn in dp with no viewBox; the gradient follows the ellipse's own box.
 */
function ContactShadow({ color, width }: { readonly color: string; readonly width: number }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <Svg height={SHADOW_HEIGHT} pointerEvents="none" style={styles.shadow} width={width}>
      <Defs>
        <RadialGradient cx="50%" cy="50%" id={`${id}s`} rx="50%" ry="50%">
          <Stop offset={0} stopColor={color} stopOpacity={0.7} />
          <Stop offset={0.55} stopColor={color} stopOpacity={0.35} />
          <Stop offset={1} stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse cx={width / 2} cy={SHADOW_HEIGHT / 2} fill={`url(#${id}s)`} rx={width / 2} ry={SHADOW_HEIGHT / 2} />
    </Svg>
  );
}

type Floater = {
  readonly icon: Icon3DName;
  /** The centre, as shares of the banner's face. */
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly tilt: number;
  /** Small, out of focus and faded, so the sharp ones read as near (the sign-in scene's far plane). */
  readonly far?: true;
};

/**
 * Each banner's floating objects, three at most: two sharp at the sides of the scene and one far behind, all
 * in the upper part of the face so the headline below stays clear. Each says something about its banner.
 */
const MESH: Record<Banner['scene'], readonly Floater[]> = {
  // Up on one side, down on the other, the profit-and-loss tile above them, sharp so its letters read: what the battle is scored on.
  battle: [
    { icon: 'pump', x: 0.1, y: 0.4, size: dp(38), tilt: -10 },
    { icon: 'dump', x: 0.9, y: 0.4, size: dp(38), tilt: 10 },
    { icon: 'pnl', x: 0.24, y: 0.12, size: dp(32), tilt: -8 },
  ],
  clock: [
    { icon: 'flag', x: 0.16, y: 0.34, size: dp(40), tilt: -10 },
    { icon: 'leverage', x: 0.84, y: 0.4, size: dp(38), tilt: 12 },
    { icon: 'bolt', x: 0.26, y: 0.1, size: dp(24), tilt: 14, far: true },
  ],
  crown: [
    { icon: 'medal', x: 0.1, y: 0.34, size: dp(40), tilt: -10 },
    { icon: 'trophy', x: 0.9, y: 0.36, size: dp(38), tilt: 12 },
    { icon: 'coin', x: 0.76, y: 0.1, size: dp(24), tilt: -12, far: true },
  ],
};
/** How far a sharp object drifts and sways (the far one half that, as parallax), and its loop. */
const DRIFT = dp(4);
const SWAY = 2.5;
const FAR = { blur: 1.2, opacity: 0.55 } as const;
/** Clear space between any object and the face's edge, so none is cut. */
const EDGE = spacing.sm;

/** One floating object: tilted, drifting and swaying on its own phase of the shared clock (UI thread). */
function Floating({ clock, floater, phase, x, y }: {
  readonly clock: SharedValue<number>;
  readonly floater: Floater;
  readonly phase: number;
  readonly x: number;
  readonly y: number;
}) {
  const depth = floater.far ? 0.5 : 1;
  const drift = useAnimatedStyle(() => {
    const t = clock.get() + phase;
    return {
      transform: [
        { translateY: Math.sin(t) * DRIFT * depth },
        { rotate: `${floater.tilt + Math.cos(t) * SWAY * depth}deg` },
      ],
    };
  });
  return (
    <Animated.View style={[styles.floater, { left: x, top: y, opacity: floater.far ? FAR.opacity : 1 }, drift]}>
      <Icon3D {...(floater.far ? { blur: FAR.blur } : null)} name={floater.icon} size={floater.size} />
    </Animated.View>
  );
}

/** The banner's floating objects, placed from the face's measured box and kept inside it. */
function Mesh({ clock, items }: { readonly clock: SharedValue<number>; readonly items: readonly Floater[] }) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  return (
    <View
      onLayout={(event) => {
        const next = { width: Math.round(event.nativeEvent.layout.width), height: Math.round(event.nativeEvent.layout.height) };
        if (next.width !== box.width || next.height !== box.height) setBox(next);
      }}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {box.width > 0 ? items.map((floater, index) => {
        // A tilted square reaches past its sides; keep room for that and the drift.
        const reach = floater.size * 0.6 + DRIFT;
        const x = clamp(floater.x * box.width, EDGE + reach, box.width - EDGE - reach) - floater.size / 2;
        const y = clamp(floater.y * box.height, EDGE + reach, box.height - EDGE - reach) - floater.size / 2;
        return <Floating clock={clock} floater={floater} key={floater.icon} phase={(index * Math.PI * 2) / items.length} x={x} y={y} />;
      }) : null}
    </View>
  );
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/** The objects' shared loop: one turn every `motion.arena.floatMs`, only while the screen is in front. */
function useFloatClock() {
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const clock = useSharedValue(0);
  useEffect(() => {
    if (!focused || reduceMotion) return;
    clock.set(withRepeat(withTiming(Math.PI * 2, { duration: motion.arena.floatMs, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(clock);
  }, [clock, focused, reduceMotion]);
  return clock;
}

/** Soft white rays from the scene, few and faint so the cats lead; drawn at the measured size, fading to zero. */
function Rays() {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [box, setBox] = useState({ width: 0, height: 0 });
  const { width, height } = box;
  const cx = width / 2;
  const cy = spacing.lg + SCENE_HEIGHT * 0.55;
  const reach = Math.hypot(width, height);
  const rays = Array.from({ length: RAYS }, (_, index) => {
    const from = ((index * (360 / RAYS) - 6) * Math.PI) / 180;
    const to = ((index * (360 / RAYS) + 6) * Math.PI) / 180;
    return `M${cx} ${cy}L${cx + reach * Math.cos(from)} ${cy + reach * Math.sin(from)}L${cx + reach * Math.cos(to)} ${cy + reach * Math.sin(to)}Z`;
  }).join('');
  return (
    <View
      onLayout={(event) => {
        const next = { width: Math.round(event.nativeEvent.layout.width), height: Math.round(event.nativeEvent.layout.height) };
        if (next.width !== width || next.height !== height) setBox(next);
      }}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {width > 0 && height > 0 ? (
        <Svg height={height} width={width}>
          <Defs>
            <RadialGradient cx={cx} cy={cy} gradientUnits="userSpaceOnUse" id={`${id}r`} r={width * 0.55}>
              <Stop offset={0} stopColor={light.sheet} stopOpacity={0.16} />
              <Stop offset={1} stopColor={light.sheet} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Path d={rays} fill={`url(#${id}r)`} />
        </Svg>
      ) : null}
    </View>
  );
}

function BannerCard({ banner, clock }: { readonly banner: Banner; readonly clock: SharedValue<number> }) {
  const { tone } = banner;
  return (
    <View accessibilityLabel={`${banner.title}. ${banner.facts.join(', ')}`} accessible style={[styles.lip, { backgroundColor: tone.lip }]}>
      <View style={[styles.face, { backgroundColor: tone.face }]}>
        <Rays />
        <Mesh clock={clock} items={MESH[banner.scene]} />
        <Scene scene={banner.scene} tone={tone} />
        <FitText containerStyle={styles.line} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8}
          style={[styles.title, { color: tone.label }]}>
          {banner.title}
        </FitText>
      </View>
    </View>
  );
}

/**
 * Perps Arena's own banners, on Home's looping carousel (it turns by itself while the screen is in front and
 * holds while touched), as centred battle cards. One focal point each, the way game event art is built: the
 * cats first, then a short headline; nothing else to read. Each is a solid game colour on its lip with faint
 * rays and three of the app's 3D objects floating at the scene's sides. Runs to the screen's edges; the carousel pads
 * itself onto `gutter`.
 */
export const ArenaBanners = memo(function ArenaBanners({ gutter, network }: {
  readonly gutter: number;
  readonly network: string | null;
}) {
  const items = useMemo(() => banners(network), [network]);
  const clock = useFloatClock();
  return (
    <LoopCarousel
      accessibilityLabel="How Perps Arena works"
      gutter={gutter}
      items={items}
      keyOf={(banner) => banner.id}
      renderItem={(banner) => <BannerCard banner={banner} clock={clock} />}
    />
  );
});

const styles = StyleSheet.create({
  // A solid face on a 4 lip in a deeper step of its colour, the app's raised card; 32 corners.
  lip: { flex: 1, paddingBottom: LIP, borderRadius: radii.panel, borderCurve: 'continuous' },
  // One centre axis: the scene, then the headline 12 under it; 20 in.
  face: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.lg,
    borderRadius: radii.panel, borderCurve: 'continuous', overflow: 'hidden',
  },
  scene: { height: SCENE_HEIGHT, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'flex-end' },
  // Under the cast's feet: its centre line at their base, so half the shadow shows below them.
  shadow: { position: 'absolute', bottom: 0 },
  cast: { paddingBottom: SHADOW_HEIGHT / 2 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs },
  vs: { alignSelf: 'center', zIndex: 1, marginHorizontal: -spacing.sm },
  // Centred on the row, so the blades cross under the badge, the points rise above it and the hilts sit below.
  swords: { position: 'absolute', left: '50%', marginLeft: -SWORDS / 2, top: '50%', marginTop: -SWORDS / 2 },
  // The stopwatch on a white disc on the cat's lower right, like a badge.
  badge: {
    position: 'absolute', right: -BADGE_DISC / 3, bottom: -dp(2), width: BADGE_DISC, height: BADGE_DISC,
    borderRadius: BADGE_DISC / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: light.sheet,
  },
  crowned: { alignItems: 'center' },
  // The crown rests on the cat's head, tilted a little, overlapping the top of its ring.
  crown: { marginBottom: -dp(12), zIndex: 1, transform: [{ rotate: '-10deg' }] },
  mirror: { transform: [{ scaleX: -1 }] },
  line: { alignSelf: 'stretch' },
  // The headline: Poppins Bold 28, the welcome size, white on the face.
  title: { ...typography.welcome, textAlign: 'center' },
  floater: { position: 'absolute' },
});
