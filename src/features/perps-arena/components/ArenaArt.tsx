import { useIsFocused } from 'expo-router';
import { useEffect, useId, useState, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeInLeft, FadeInRight, ZoomIn, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue,
  withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Path, RadialGradient, Stop } from 'react-native-svg';

import { AVATARS, type AvatarProps } from '@/components/brand/catAvatars';
import { ARENA_CODE_LENGTH, ARENA_TIERS, type Tier } from '@/integrations/perps-arena/protocol';
import { dp, textCap } from '@/theme/density';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

/** A cover's hue: the flat face, the deeper key step for its second plane, and the ink for its marks. */
export type ArenaTone = { readonly face: string; readonly key: string; readonly ink: string };

const tile = light.marketTile;
const green = light.filterKey.green;
/** One hue per pool, from the market tiles and the green key, so neighbouring cards always differ. */
const POOL_TONE: Record<Tier, ArenaTone> = {
  '1': { face: tile.blue.face, key: tile.blue.key, ink: tile.blue.ink },
  '2': { face: green.fill, key: green.lip, ink: green.ink },
  '5': { face: tile.peach.face, key: tile.peach.key, ink: tile.peach.ink },
  '10': { face: tile.butter.face, key: tile.butter.key, ink: tile.butter.ink },
};
const ROOM_TONE: ArenaTone = { face: tile.violet.face, key: tile.violet.key, ink: tile.violet.ink };

/** A quick-match stake's pool, or null for any other stake (a private room's). */
export function arenaTier(stake: string): Tier | null {
  return ARENA_TIERS.find((tier) => tier === stake) ?? null;
}

/** The hue for a stake: its pool's, or the private room's violet for a stake no pool has. */
export function arenaTone(stake: string): ArenaTone {
  const tier = arenaTier(stake);
  return tier === null ? ROOM_TONE : POOL_TONE[tier];
}

/** The face-off's centre sits about two thirds down a cover (under the tag row); the rays meet there. */
const FACE_OFF_FOCUS = 0.62;
const ROOM_HEIGHT = dp(112);
const FACE = dp(40);
const VS_OVERLAP = dp(6);
const ROOM_FACE = dp(40);
/** The faces on a full-screen cover, where the scene is the screen's subject. */
const FACE_LARGE = dp(72);
const ROOM_FACE_LARGE = dp(64);
/** On a full-screen cover the tag row is a small share of the height, so the face-off sits near the middle. */
const GROWN_FOCUS = 0.52;
const RING = dp(3);
const BAR_W = dp(4);
const BAR_H = dp(10);
const CODE_SLOT = dp(6);
const ART_IN = motion.arena.artIn;
const FROM_LEFT = FadeInLeft.springify().duration(ART_IN.duration).dampingRatio(ART_IN.dampingRatio);
const FROM_RIGHT = FadeInRight.springify().duration(ART_IN.duration).dampingRatio(ART_IN.dampingRatio);
const BADGE_IN = ZoomIn.springify().duration(ART_IN.duration).dampingRatio(ART_IN.dampingRatio).delay(ART_IN.badgeDelayMs);

/** A face for a cover, by its place in the avatar set. */
export function arenaFace(index: number): ComponentType<AvatarProps> {
  return AVATARS[((index % AVATARS.length) + AVATARS.length) % AVATARS.length] ?? AVATARS[0];
}

/** A cat face in a white ring: one of the two players in a cover. */
function Player({ face: Avatar, size }: { readonly face: ComponentType<AvatarProps>; readonly size: number }) {
  return (
    <View style={[styles.player, { width: size + RING * 2, height: size + RING * 2, borderRadius: size / 2 + RING }]}>
      <Avatar size={size} />
    </View>
  );
}

/**
 * The opponent still being looked for: a white disc ringed in the cover's ink with a question mark, breathing
 * while the screen is in front (a loop, so it stops when covered) and still under reduce motion.
 */
function Unknown({ face, ink }: { readonly face: number; readonly ink: string }) {
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (!focused || reduceMotion) return;
    const half = motion.arena.searchPulseMs / 2;
    pulse.set(withRepeat(withSequence(withTiming(1, { duration: half }), withTiming(0, { duration: half })), -1));
    return () => { cancelAnimation(pulse); pulse.set(0); };
  }, [focused, pulse, reduceMotion]);
  const breathe = useAnimatedStyle(() => ({ transform: [{ scale: 1 + pulse.get() * 0.06 }] }));
  const size = face + RING * 2;
  return (
    <Animated.View style={[styles.unknown, { width: size, height: size, borderRadius: size / 2, borderColor: ink }, breathe]}>
      <Text maxFontSizeMultiplier={textCap(1.1)} style={[face > FACE ? styles.markLarge : styles.unknownMark, { color: ink }]}>?</Text>
    </Animated.View>
  );
}

/** A short label on a white key, in the cover's ink (5.4:1 or more on white). */
function Tag({ children, ink }: { readonly children: string; readonly ink: string }) {
  return (
    <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.tag, { color: ink }]}>{children}</Text>
  );
}

/**
 * A cover's backdrop, drawn at its measured size in dp (no viewBox, so nothing stretches): the flat face,
 * a second plane in the key step, and soft white rays from the scene's subject that fade to zero.
 */
function Backdrop({ children, focusY = 0.5, grow = false, height: fixed, plane, tone }: {
  readonly children: ReactNode;
  /** Where the rays meet, as a share of the height: on the scene's subject. */
  readonly focusY?: number;
  /** Fills the height its parent gives it (a full-screen card), drawn at whatever that measures. */
  readonly grow?: boolean;
  /** A fixed height; without one the cover takes its content's height. */
  readonly height?: number;
  readonly plane: (width: number, height: number) => string;
  readonly tone: ArenaTone;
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
      style={[styles.cover, grow ? styles.grow : fixed === undefined ? null : { height: fixed }, { backgroundColor: tone.face }]}
    >
      {width > 0 && height > 0 ? (
        <Svg height={height} pointerEvents="none" style={StyleSheet.absoluteFill} width={width}>
          <Defs>
            <RadialGradient cx={cx} cy={cy} gradientUnits="userSpaceOnUse" id={`${id}g`} r={Math.max(width, height) * 0.55}>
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
 * Two players face to face with a VS badge between them, under a tag row: the scene every Arena cover with
 * a match in it shares. `right` is the opponent's face, or null while one is being looked for. `level` adds
 * the stake's bars (its place among the four pools). Decorative: the card's text carries the facts.
 */
export function FaceOffArt({ grow = false, left, level, right, tag, tone }: {
  /** Fills a full-screen card: the face-off grows to its large size and centres in the space. */
  readonly grow?: boolean;
  readonly left: ComponentType<AvatarProps>;
  readonly level?: number | null;
  readonly right: ComponentType<AvatarProps> | null;
  readonly tag: string;
  readonly tone: ArenaTone;
}) {
  const face = grow ? FACE_LARGE : FACE;
  return (
    <Backdrop focusY={grow ? GROWN_FOCUS : FACE_OFF_FOCUS} grow={grow} plane={splitPlane} tone={tone}>
      <View style={[styles.pool, grow && styles.grow]}>
        <View style={styles.poolTop}>
          <Tag ink={tone.ink}>{tag}</Tag>
          {level == null ? null : (
            <View style={styles.bars}>
              {ARENA_TIERS.map((item, index) => (
                <View key={item} style={[styles.bar, { backgroundColor: index < level ? tone.ink : light.sheet }]} />
              ))}
            </View>
          )}
        </View>
        {/* The badge overlaps both faces a little, so the three read as one face-off. */}
        <View style={[styles.faceOff, grow && styles.grow]}>
          <Animated.View entering={FROM_LEFT}><Player face={left} size={face} /></Animated.View>
          <Animated.View entering={BADGE_IN} style={[styles.vs, grow && styles.vsLarge]}>
            <Text maxFontSizeMultiplier={textCap(1.1)} style={grow ? styles.vsTextLarge : styles.vsText}>VS</Text>
          </Animated.View>
          <Animated.View entering={FROM_RIGHT}>
            {right === null ? <Unknown face={face} ink={tone.ink} /> : <Player face={right} size={face} />}
          </Animated.View>
        </View>
      </View>
    </Backdrop>
  );
}

/** A quick-match pool's cover: the face-off in the pool's hue, with its PvP tag and level bars. */
export function PoolArt({ tier }: { readonly tier: Tier }) {
  const level = ARENA_TIERS.indexOf(tier) + 1;
  return (
    <FaceOffArt left={arenaFace(level * 2 - 2)} level={level} right={arenaFace(level * 2 - 1)} tag="PvP" tone={POOL_TONE[tier]} />
  );
}

const doorPlane = (width: number, height: number) => {
  const tall = height > ROOM_HEIGHT;
  const doorWidth = tall ? Math.min(width * 0.46, dp(180)) : Math.min(width * 0.42, dp(150));
  const radius = doorWidth / 2;
  const left = (width - doorWidth) / 2;
  // A door keeps a door's proportions on a tall cover, standing on the floor rather than reaching the top.
  const top = Math.max(dp(14), tall ? height - doorWidth * 1.7 : 0);
  return `M${left} ${height}V${top + radius}A${radius} ${radius} 0 0 1 ${left + doorWidth} ${top + radius}V${height}Z`;
};

/**
 * The private room's cover: a doorway in the key step with two friends inside it, and the room code's eight
 * slots on a white key under them. `friend` null shows the seat still waiting for the invited player.
 * Decorative: the real code is shown as text beside the cover.
 */
export function RoomArt({ friend = arenaFace(8), grow = false, you = arenaFace(2) }: {
  readonly friend?: ComponentType<AvatarProps> | null;
  /** Fills a full-screen card, the door and its friends at their large size. */
  readonly grow?: boolean;
  readonly you?: ComponentType<AvatarProps>;
}) {
  const half = ARENA_CODE_LENGTH / 2;
  const face = grow ? ROOM_FACE_LARGE : ROOM_FACE;
  return (
    <Backdrop grow={grow} height={ROOM_HEIGHT} plane={doorPlane} tone={ROOM_TONE}>
      <View style={styles.friends}>
        <Animated.View entering={FROM_LEFT}><Player face={you} size={face} /></Animated.View>
        <Animated.View entering={FROM_RIGHT} style={styles.friendOverlap}>
          {friend === null ? <Unknown face={face} ink={ROOM_TONE.ink} /> : <Player face={friend} size={face} />}
        </Animated.View>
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
  // A white disc on the cover with its ring in the ink, so it reads as a seat still to be filled.
  unknown: { alignItems: 'center', justifyContent: 'center', borderWidth: RING, backgroundColor: light.sheet },
  unknownMark: { ...typography.navTitle, includeFontPadding: false },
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
  vsLarge: { marginHorizontal: -VS_OVERLAP * 1.5, paddingHorizontal: spacing.sm, borderWidth: dp(3) },
  vsTextLarge: { ...typography.welcome, color: light.textOnSolid, includeFontPadding: false },
  markLarge: { ...typography.welcome, includeFontPadding: false },
  grow: { flex: 1 },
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
