import { useId, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInLeft, FadeInRight, ZoomIn } from 'react-native-reanimated';
import Svg, { Defs, Path, RadialGradient, Stop } from 'react-native-svg';

import { AVATARS } from '@/components/brand/catAvatars';
import { ARENA_CODE_LENGTH, ARENA_TIERS, type Tier } from '@/integrations/perps-arena/protocol';
import { dp, textCap } from '@/theme/density';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

/** A cover's hue: the flat face, the deeper key step for its second plane, and the ink for its marks. */
type Tone = { readonly face: string; readonly key: string; readonly ink: string };

const tile = light.marketTile;
const green = light.filterKey.green;
/** One hue per pool, from the market tiles and the green key, so neighbouring cards always differ. */
const POOL_TONE: Record<Tier, Tone> = {
  '1': { face: tile.blue.face, key: tile.blue.key, ink: tile.blue.ink },
  '2': { face: green.fill, key: green.lip, ink: green.ink },
  '5': { face: tile.peach.face, key: tile.peach.key, ink: tile.peach.ink },
  '10': { face: tile.butter.face, key: tile.butter.key, ink: tile.butter.ink },
};
const ROOM_TONE: Tone = { face: tile.violet.face, key: tile.violet.key, ink: tile.violet.ink };

/** The face-off's centre sits about two thirds down a pool cover (under the tag row); the rays meet there. */
const POOL_FOCUS = 0.62;
const ROOM_HEIGHT = dp(112);
const FACE = dp(40);
const VS_OVERLAP = dp(6);
const ROOM_FACE = dp(40);
const RING = dp(3);
const BAR_W = dp(4);
const BAR_H = dp(10);
const CODE_SLOT = dp(6);
const ART_IN = motion.arena.artIn;
const FROM_LEFT = FadeInLeft.springify().duration(ART_IN.duration).dampingRatio(ART_IN.dampingRatio);
const FROM_RIGHT = FadeInRight.springify().duration(ART_IN.duration).dampingRatio(ART_IN.dampingRatio);
const BADGE_IN = ZoomIn.springify().duration(ART_IN.duration).dampingRatio(ART_IN.dampingRatio).delay(ART_IN.badgeDelayMs);

/** A cat face in a white ring: one of the two players in a cover. */
function Player({ index, size }: { readonly index: number; readonly size: number }) {
  const Avatar = AVATARS[index % AVATARS.length] ?? AVATARS[0];
  return (
    <View style={[styles.player, { width: size + RING * 2, height: size + RING * 2, borderRadius: size / 2 + RING }]}>
      <Avatar size={size} />
    </View>
  );
}

/** A short label on a white key, in the cover's ink (5.4:1 or more on white). */
function Tag({ children, ink }: { readonly children: string; readonly ink: string }) {
  return (
    <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.tag, { color: ink }]}>{children}</Text>
  );
}

/**
 * A cover's backdrop, drawn at its measured width in dp (no viewBox, so nothing stretches): the flat face,
 * a second plane in the key step cut on a diagonal, and soft white rays from `focus` that fade to zero.
 */
function Backdrop({ children, focusY = 0.5, height: fixed, plane, tone }: {
  readonly children: ReactNode;
  /** Where the rays meet, as a share of the height: on the scene's subject. */
  readonly focusY?: number;
  /** A fixed height; without one the cover takes its content's height. */
  readonly height?: number;
  readonly plane: (width: number, height: number) => string;
  readonly tone: Tone;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [box, setBox] = useState({ width: 0, height: 0 });
  const { width } = box;
  const height = fixed ?? box.height;
  const cx = width / 2;
  const cy = height * focusY;
  const reach = Math.hypot(width, height);
  const rays = Array.from({ length: 8 }, (_, index) => {
    const from = ((index * 45 - 6) * Math.PI) / 180;
    const to = ((index * 45 + 6) * Math.PI) / 180;
    return `M${cx} ${cy}L${cx + reach * Math.cos(from)} ${cy + reach * Math.sin(from)}L${cx + reach * Math.cos(to)} ${cy + reach * Math.sin(to)}Z`;
  }).join('');
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => {
        const next = { width: Math.round(event.nativeEvent.layout.width), height: Math.round(event.nativeEvent.layout.height) };
        if (next.width !== box.width || next.height !== box.height) setBox(next);
      }}
      style={[styles.cover, fixed === undefined ? null : { height: fixed }, { backgroundColor: tone.face }]}
    >
      {width > 0 && height > 0 ? (
        <Svg height={height} pointerEvents="none" style={StyleSheet.absoluteFill} width={width}>
          <Defs>
            <RadialGradient cx={cx} cy={cy} gradientUnits="userSpaceOnUse" id={`${id}g`} r={width * 0.55}>
              <Stop offset={0} stopColor={light.sheet} stopOpacity={0.6} />
              <Stop offset={1} stopColor={light.sheet} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Path d={plane(width, height)} fill={tone.key} />
          <Path d={rays} fill={`url(#${id}g)`} />
        </Svg>
      ) : null}
      {children}
    </View>
  );
}

const splitPlane = (width: number, height: number) =>
  `M${width * 0.58} 0H${width}V${height}H${width * 0.42}Z`;

/**
 * A quick-match pool's cover: two players face to face with a VS badge between them, a PvP tag, and level
 * bars that rise with the stake (the pool's place among the four). The same scene on every pool; the hue,
 * the faces and the level change with its value. Decorative: the card's text carries the facts.
 */
export function PoolArt({ tier }: { readonly tier: Tier }) {
  const tone = POOL_TONE[tier];
  const level = ARENA_TIERS.indexOf(tier) + 1;
  return (
    <Backdrop focusY={POOL_FOCUS} plane={splitPlane} tone={tone}>
      <View style={styles.pool}>
        <View style={styles.poolTop}>
          <Tag ink={tone.ink}>PvP</Tag>
          <View style={styles.bars}>
            {ARENA_TIERS.map((item, index) => (
              <View key={item} style={[styles.bar, { backgroundColor: index < level ? tone.ink : light.sheet }]} />
            ))}
          </View>
        </View>
        {/* The badge overlaps both faces a little, so the three read as one face-off. */}
        <View style={styles.faceOff}>
          <Animated.View entering={FROM_LEFT}><Player index={level * 2 - 2} size={FACE} /></Animated.View>
          <Animated.View entering={BADGE_IN} style={styles.vs}>
            <Text maxFontSizeMultiplier={textCap(1.1)} style={styles.vsText}>VS</Text>
          </Animated.View>
          <Animated.View entering={FROM_RIGHT}><Player index={level * 2 - 1} size={FACE} /></Animated.View>
        </View>
      </View>
    </Backdrop>
  );
}

const doorPlane = (width: number, height: number) => {
  const doorWidth = Math.min(width * 0.42, dp(150));
  const radius = doorWidth / 2;
  const left = (width - doorWidth) / 2;
  const top = dp(14);
  return `M${left} ${height}V${top + radius}A${radius} ${radius} 0 0 1 ${left + doorWidth} ${top + radius}V${height}Z`;
};

/**
 * The private room's cover: a doorway in the key step with two friends inside it, and the room code's eight
 * slots on a white key under them, the code you share to let a friend in. Decorative.
 */
export function RoomArt() {
  const half = ARENA_CODE_LENGTH / 2;
  return (
    <Backdrop height={ROOM_HEIGHT} plane={doorPlane} tone={ROOM_TONE}>
      <View style={styles.friends}>
        <Animated.View entering={FROM_LEFT}><Player index={2} size={ROOM_FACE} /></Animated.View>
        <Animated.View entering={FROM_RIGHT} style={styles.friendOverlap}><Player index={8} size={ROOM_FACE} /></Animated.View>
      </View>
      <View style={styles.code}>
        {Array.from({ length: ARENA_CODE_LENGTH }, (_, index) => (
          <View key={index} style={[styles.slot, { backgroundColor: ROOM_TONE.ink }, index === half && styles.slotBreak]} />
        ))}
      </View>
      <View style={styles.topLeft}><Tag ink={ROOM_TONE.ink}>Private</Tag></View>
    </Backdrop>
  );
}

const styles = StyleSheet.create({
  // Clipped to its corners; the card gives it radius (card corner less its padding).
  cover: { width: '100%', overflow: 'hidden', borderCurve: 'continuous' },
  player: { borderWidth: RING, borderColor: light.sheet, backgroundColor: light.sheet, overflow: 'hidden' },
  // 8 in on every side, the tag row 4 above the face-off: the cover's height follows from its content.
  pool: { padding: spacing.xs, gap: spacing.xxs },
  poolTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  faceOff: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  // The app's dark pill (neutral 12) with white lettering, 16.9:1; tilted a little, as a versus stamp is.
  vs: {
    zIndex: 1, marginHorizontal: -VS_OVERLAP, paddingHorizontal: spacing.xs, borderRadius: radii.pill,
    backgroundColor: light.pillOn, borderWidth: dp(2), borderColor: light.sheet, transform: [{ rotate: '-8deg' }],
  },
  vsText: { ...typography.navTitle, color: light.textOnSolid, includeFontPadding: false },
  topLeft: { position: 'absolute', top: spacing.xs, left: spacing.xs },
  tag: {
    ...typography.bannerChip, backgroundColor: light.sheet, overflow: 'hidden',
    paddingHorizontal: spacing.xs, paddingVertical: dp(2), borderRadius: radii.pill,
  },
  bars: { flexDirection: 'row', alignItems: 'center', gap: dp(2) },
  bar: { width: BAR_W, height: BAR_H, borderRadius: BAR_W / 2 },
  friends: {
    position: 'absolute', left: 0, right: 0, bottom: spacing.xs + CODE_SLOT + dp(16),
    flexDirection: 'row', justifyContent: 'center',
  },
  friendOverlap: { marginLeft: -dp(10) },
  code: {
    position: 'absolute', bottom: spacing.xs, alignSelf: 'center', flexDirection: 'row', alignItems: 'center',
    gap: dp(3), paddingHorizontal: spacing.xs, paddingVertical: dp(5),
    backgroundColor: light.sheet, borderRadius: radii.pill,
  },
  slot: { width: CODE_SLOT, height: CODE_SLOT, borderRadius: dp(1.5) },
  slotBreak: { marginLeft: dp(5) },
});
