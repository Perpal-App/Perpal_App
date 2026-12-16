import { memo, useId, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Path, RadialGradient, Stop } from 'react-native-svg';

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
  readonly tags: readonly string[];
  readonly title: string;
  readonly body: string;
};

const FACE = dp(52);
/** The scene's band: the tallest scene (the crowned cat) with its crown, so every banner's text starts level. */
const SCENE_HEIGHT = dp(80);
const BADGE = dp(30);
const CROWN = dp(32);
const COINS = dp(40);
const LIP = dp(4);
const RAYS = 12;

/**
 * The rules of the game as three battle cards: the battle, the round, and the prize. Every fact is the Arena's
 * own (the market, the paper funds, the round's length, entries and leverage, and the payout rule the stake
 * approval states); none is a live figure, so none can go stale.
 */
function banners(network: string | null): readonly Banner[] {
  return [
    {
      id: 'battle', tone: light.button.violet, scene: 'battle', tags: network === null ? ['PvP'] : ['PvP', network],
      title: 'Perps battle', body: 'SOL-PERP 1v1. $1,000 in paper funds each.',
    },
    {
      id: 'round', tone: light.button.blue, scene: 'clock', tags: ['30 s round'],
      title: 'Battle the clock', body: '3 entries a round at 50× paper leverage.',
    },
    {
      id: 'prize', tone: light.button.green, scene: 'crown', tags: ['Winner takes both'],
      title: 'Top balance wins', body: 'The winner takes both stakes. A tie returns yours.',
    },
  ];
}

/** The banner's picture, cats in each: a face-off, a cat racing the round's clock, the crowned winner. */
function Scene({ scene }: { readonly scene: Banner['scene'] }) {
  if (scene === 'battle') {
    return (
      <View style={styles.row}>
        <ArenaPlayer face={arenaFace(0)} size={FACE} />
        <View style={styles.vs}><GoldVs compact /></View>
        <ArenaPlayer face={arenaFace(5)} size={FACE} />
      </View>
    );
  }
  if (scene === 'clock') {
    return (
      <View>
        <ArenaPlayer face={arenaFace(3)} size={FACE} />
        <View style={styles.badge}><Icon3D grounded name="stopwatch" size={BADGE} /></View>
      </View>
    );
  }
  return (
    <View style={styles.row}>
      <Icon3D name="coinPair" size={COINS} />
      <View style={styles.crowned}>
        <View style={styles.crown}><Icon3D grounded name="crown" size={CROWN} /></View>
        <ArenaPlayer face={arenaFace(8)} size={FACE} />
      </View>
      <View style={styles.mirror}><Icon3D name="coinPair" size={COINS} /></View>
    </View>
  );
}

/** Soft white rays from the scene, drawn once at the measured size (no viewBox), fading to zero. */
function Rays() {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [box, setBox] = useState({ width: 0, height: 0 });
  const { width, height } = box;
  const cx = width / 2;
  const cy = spacing.xl + dp(28) + SCENE_HEIGHT / 2;
  const reach = Math.hypot(width, height);
  const rays = Array.from({ length: RAYS }, (_, index) => {
    const from = ((index * (360 / RAYS) - 5) * Math.PI) / 180;
    const to = ((index * (360 / RAYS) + 5) * Math.PI) / 180;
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
            <RadialGradient cx={cx} cy={cy} gradientUnits="userSpaceOnUse" id={`${id}r`} r={width * 0.6}>
              <Stop offset={0} stopColor={light.sheet} stopOpacity={0.24} />
              <Stop offset={1} stopColor={light.sheet} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Path d={rays} fill={`url(#${id}r)`} />
        </Svg>
      ) : null}
    </View>
  );
}

function BannerCard({ banner, children }: { readonly banner: Banner; readonly children: ReactNode }) {
  const { tone } = banner;
  return (
    <View accessibilityLabel={`${banner.title}. ${banner.body}`} accessible style={[styles.lip, { backgroundColor: tone.lip }]}>
      <View style={[styles.face, { backgroundColor: tone.face }]}>
        <Rays />
        <View style={styles.tags}>
          {banner.tags.map((tag) => (
            <Text key={tag} maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.tag, { color: tone.lip }]}>
              {tag}
            </Text>
          ))}
        </View>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.scene}>{children}</View>
        <FitText containerStyle={styles.line} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8}
          style={[styles.title, { color: tone.label }]}>
          {banner.title}
        </FitText>
        <Text maxFontSizeMultiplier={textCap(1.2)} numberOfLines={2} style={[styles.body, { color: tone.label }]}>
          {banner.body}
        </Text>
      </View>
    </View>
  );
}

/**
 * Perps Arena's own banners, on Home's looping carousel (it turns by itself while the screen is in front and
 * holds while touched), laid out as centred battle cards rather than Home's split banners: the tags, a scene
 * of Perpal's cats, the headline, and its line, all on the card's centre axis. Each is a solid game colour on
 * its lip with soft rays from the scene. Runs to the screen's edges; the carousel pads itself onto `gutter`.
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
      renderItem={(banner) => <BannerCard banner={banner}><Scene scene={banner.scene} /></BannerCard>}
    />
  );
});

const styles = StyleSheet.create({
  // A solid face on a 4 lip in a deeper step of its colour, the app's raised card; 32 corners.
  lip: { flex: 1, paddingBottom: LIP, borderRadius: radii.panel, borderCurve: 'continuous' },
  // One centre axis: tags, scene, headline, line, 24 in, 8 between the groups.
  face: {
    flex: 1, alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xl, paddingHorizontal: spacing.lg,
    borderRadius: radii.panel, borderCurve: 'continuous', overflow: 'hidden',
  },
  tags: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.xxs },
  // White keys, inked in the banner's own lip (8.6:1 or more on white).
  tag: {
    ...typography.bannerChip, flexShrink: 0, backgroundColor: light.sheet, overflow: 'hidden',
    paddingHorizontal: spacing.xs, paddingVertical: dp(2), borderRadius: radii.pill,
  },
  scene: { height: SCENE_HEIGHT, alignItems: 'center', justifyContent: 'flex-end' },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs },
  vs: { alignSelf: 'center' },
  // The clock sits on the cat's lower right, overlapping its ring like a badge.
  badge: { position: 'absolute', right: -BADGE / 3, bottom: -dp(4) },
  crowned: { alignItems: 'center' },
  // The crown rests on the cat's head, tilted a little, overlapping the top of its ring.
  crown: { marginBottom: -dp(10), zIndex: 1, transform: [{ rotate: '-10deg' }] },
  mirror: { transform: [{ scaleX: -1 }] },
  line: { alignSelf: 'stretch' },
  title: { ...typography.cardHeading, textAlign: 'center' },
  body: { ...typography.bannerBody, textAlign: 'center' },
});
