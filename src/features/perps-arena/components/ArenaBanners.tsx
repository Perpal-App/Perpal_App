import { memo, useId, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Ellipse, Path, RadialGradient, Stop } from 'react-native-svg';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { FitText } from '@/components/ui/FitText';
import { LoopCarousel } from '@/features/home/public';
import { dp, textCap } from '@/theme/density';
import { light, radii, spacing, typography } from '@/theme/tokens';

import { ArenaPlayer, GoldVs, arenaFace } from './ArenaArt';

/** Each banner's face: a raised button colour, white lettering on it (violet 5.30, blue 4.94, green 4.70:1). */
type Tone = { readonly face: string; readonly lip: string; readonly label: string };
type Banner = {
  readonly id: string;
  readonly tone: Tone;
  readonly scene: 'battle' | 'clock' | 'crown';
  readonly title: string;
  /** The facts, each a short chip under the headline: the only words besides it. */
  readonly chips: readonly string[];
};

const FACE = dp(64);
/** The scene's band, tall enough for the crowned cat, so every headline starts level. */
const SCENE_HEIGHT = dp(100);
/** The contact shadow under each scene: as wide as what stands on it, a shallow ellipse. */
const SHADOW_WIDTH: Record<'battle' | 'clock' | 'crown', number> = { battle: dp(196), clock: dp(92), crown: dp(176) };
const SHADOW_HEIGHT = dp(18);
const BADGE = dp(34);
const BADGE_DISC = BADGE + dp(6);
const CROWN = dp(38);
const COINS = dp(44);
const SPARK = dp(10);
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
      chips: network === null ? ['PvP', 'SOL-PERP'] : ['PvP', 'SOL-PERP', network],
    },
    { id: 'round', tone: light.button.blue, scene: 'clock', title: 'Beat the clock', chips: ['30 s', '3 entries', '50×'] },
    { id: 'prize', tone: light.button.green, scene: 'crown', title: 'Winner takes both', chips: ['Top balance wins', 'Ties refund'] },
  ];
}

/**
 * The banner's hero: Perpal's cats on a soft contact shadow in the banner's deeper step. A face-off with the gold
 * VS badge, a cat racing the round's stopwatch (on a white disc, so the sky clock never sinks into the blue),
 * and the crowned winner between two coin stacks.
 */
function Scene({ scene, tone }: { readonly scene: Banner['scene']; readonly tone: Tone }) {
  let cast: ReactNode;
  if (scene === 'battle') {
    cast = (
      <View style={styles.row}>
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

/** Two gold sparks and one white, off the axis, unevenly sized: game flavour that stays clear of the words. */
const SPARKS = [
  { left: '12%', top: '18%', size: SPARK, gold: true },
  { left: '84%', top: '26%', size: SPARK * 0.7, gold: false },
  { left: '78%', top: '8%', size: SPARK * 0.8, gold: true },
] as const;

function spark(size: number) {
  const s = size / 2;
  return `M${s} 0Q${s} ${s} ${size} ${s}Q${s} ${s} ${s} ${size}Q${s} ${s} 0 ${s}Q${s} ${s} ${s} 0Z`;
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
      {SPARKS.map((item) => (
        <Svg height={item.size} key={item.left} style={[styles.spark, { left: item.left, top: item.top }]} width={item.size}>
          <Path d={spark(item.size)} fill={item.gold ? light.arenaStage.spark : light.sheet} opacity={item.gold ? 1 : 0.8} />
        </Svg>
      ))}
    </View>
  );
}

function BannerCard({ banner }: { readonly banner: Banner }) {
  const { tone } = banner;
  return (
    <View accessibilityLabel={`${banner.title}. ${banner.chips.join(', ')}`} accessible style={[styles.lip, { backgroundColor: tone.lip }]}>
      <View style={[styles.face, { backgroundColor: tone.face }]}>
        <Rays />
        <Scene scene={banner.scene} tone={tone} />
        <FitText containerStyle={styles.line} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8}
          style={[styles.title, { color: tone.label }]}>
          {banner.title}
        </FitText>
        <View style={styles.chips}>
          {banner.chips.map((chip) => (
            <Text key={chip} maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.chip, { color: tone.lip }]}>
              {chip}
            </Text>
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * Perps Arena's own banners, on Home's looping carousel (it turns by itself while the screen is in front and
 * holds while touched), as centred battle cards. One focal point each, the way game event art is built: the
 * cats first, then a short headline, then the facts as chips; no sentence to read. Each is a
 * solid game colour on its lip with faint rays and a few sparks. Runs to the screen's edges; the carousel pads
 * itself onto `gutter`.
 */
export const ArenaBanners = memo(function ArenaBanners({ gutter, network }: {
  readonly gutter: number;
  readonly network: string | null;
}) {
  const items = useMemo(() => banners(network), [network]);
  return (
    <LoopCarousel
      accessibilityLabel="How Perps Arena works"
      gutter={gutter}
      items={items}
      keyOf={(banner) => banner.id}
      renderItem={(banner) => <BannerCard banner={banner} />}
    />
  );
});

const styles = StyleSheet.create({
  // A solid face on a 4 lip in a deeper step of its colour, the app's raised card; 32 corners.
  lip: { flex: 1, paddingBottom: LIP, borderRadius: radii.panel, borderCurve: 'continuous' },
  // One centre axis: the scene, the headline 12 under it, the chips 8 under that; 20 in.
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.xxs },
  // White keys, inked in the banner's own lip (8.6:1 or more on white).
  chip: {
    ...typography.bannerChip, flexShrink: 0, backgroundColor: light.sheet, overflow: 'hidden',
    paddingHorizontal: spacing.sm, paddingVertical: dp(3), borderRadius: radii.pill,
  },
  spark: { position: 'absolute' },
});
