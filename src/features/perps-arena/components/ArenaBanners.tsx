import { memo, useId, useMemo, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, Path, RadialGradient, Stop } from 'react-native-svg';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { FitText } from '@/components/ui/FitText';
import { LoopCarousel } from '@/features/home/public';
import { dp, textCap } from '@/theme/density';
import { light, radii, spacing, typography } from '@/theme/tokens';

/** Each banner's face: a raised button colour, white lettering on it (violet 5.30, blue 4.94, green 4.70:1). */
type Tone = { readonly face: string; readonly lip: string; readonly label: string };
type Banner = {
  readonly id: string;
  readonly tone: Tone;
  readonly icon: Icon3DName;
  readonly tags: readonly string[];
  readonly title: string;
  readonly body: string;
};

/** Wide like Home's banners, so the two carousels read as one family. */
const ASPECT = 2.2;
const ART = dp(76);
const ART_COMPACT = dp(56);
/** Real-window width under which the object gives up room before the copy does. */
const COMPACT_BELOW = 380;
const LIP = dp(4);
const RAYS = 10;

/**
 * The rules of the game, one per banner: the match, the round, and the prize. Every fact is the Arena's own
 * (the market, the paper funds, the round's length, entries and leverage, and the payout rule the stake
 * approval states); nothing is a live figure, so nothing can go stale.
 */
function banners(network: string | null): readonly Banner[] {
  return [
    {
      id: 'match', tone: light.button.violet, icon: 'trophy', tags: network === null ? ['1v1'] : ['1v1', network],
      title: 'SOL-PERP', body: '$1,000 in paper funds each. Top balance wins.',
    },
    {
      id: 'round', tone: light.button.blue, icon: 'stopwatch', tags: ['30 s round'],
      title: 'Fast rounds', body: '3 entries at 50× paper leverage.',
    },
    {
      id: 'prize', tone: light.button.green, icon: 'coinPair', tags: ['Winner takes both'],
      title: 'Double your stake', body: 'The top balance takes both stakes. A tie returns yours.',
    },
  ];
}

/** Soft white rays from the object's side of the banner, drawn once at the measured size (no viewBox). */
function Rays() {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [box, setBox] = useState({ width: 0, height: 0 });
  const { width, height } = box;
  const cx = width * 0.8;
  const cy = height * 0.5;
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
            <RadialGradient cx={cx} cy={cy} gradientUnits="userSpaceOnUse" id={`${id}r`} r={width * 0.7}>
              <Stop offset={0} stopColor={light.sheet} stopOpacity={0.26} />
              <Stop offset={1} stopColor={light.sheet} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Path d={rays} fill={`url(#${id}r)`} />
        </Svg>
      ) : null}
    </View>
  );
}

function BannerCard({ art, banner, minHeight }: { readonly art: number; readonly banner: Banner; readonly minHeight: number }) {
  const { tone } = banner;
  return (
    <View
      accessibilityLabel={`${banner.title}. ${banner.body}`}
      accessible
      style={[styles.lip, { backgroundColor: tone.lip }]}
    >
      <View style={[styles.face, { backgroundColor: tone.face, minHeight }]}>
        <Rays />
        <View style={styles.copy}>
          <View style={styles.tags}>
            {banner.tags.map((tag) => (
              <Text key={tag} maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.tag, { color: tone.lip }]}>
                {tag}
              </Text>
            ))}
          </View>
          <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.title, { color: tone.label }]}>
            {banner.title}
          </FitText>
          <Text maxFontSizeMultiplier={textCap(1.2)} numberOfLines={2} style={[styles.body, { color: tone.label }]}>
            {banner.body}
          </Text>
        </View>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.art}>
          <Icon3D name={banner.icon} size={art} />
        </View>
      </View>
    </View>
  );
}

/**
 * Perps Arena's own banners, on Home's looping carousel (it turns by itself while the screen is in front,
 * and holds while touched): the match, the round, and the prize, each a solid game colour on its lip with
 * soft rays behind the 3D object. Runs to the screen's edges; the carousel pads itself onto `gutter`.
 */
export const ArenaBanners = memo(function ArenaBanners({ gutter, network }: {
  readonly gutter: number;
  readonly network: string | null;
}) {
  const { width } = useWindowDimensions();
  const items = useMemo(() => banners(network), [network]);
  const minHeight = Math.round(Math.max(0, width - gutter * 2) / ASPECT);
  const art = width < COMPACT_BELOW ? ART_COMPACT : ART;
  return (
    <LoopCarousel
      accessibilityLabel="How Perps Arena works"
      gutter={gutter}
      items={items}
      keyOf={(banner) => banner.id}
      renderItem={(banner) => <BannerCard art={art} banner={banner} minHeight={minHeight} />}
    />
  );
});

const styles = StyleSheet.create({
  // A solid face on a 4 lip in a deeper step of its colour, the app's raised card; 32 corners.
  lip: { flex: 1, paddingBottom: LIP, borderRadius: radii.panel, borderCurve: 'continuous' },
  face: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.xl,
    borderRadius: radii.panel, borderCurve: 'continuous', overflow: 'hidden',
  },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xxs },
  // White keys, inked in the banner's own lip (7:1 or more on white).
  tag: {
    ...typography.bannerChip, flexShrink: 0, backgroundColor: light.sheet, overflow: 'hidden',
    paddingHorizontal: spacing.xs, paddingVertical: dp(2), borderRadius: radii.pill,
  },
  title: { ...typography.cardHeading },
  body: { ...typography.bannerBody },
  art: { flexShrink: 0 },
});
