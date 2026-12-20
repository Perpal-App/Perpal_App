import { Circle, G, Path, Rect } from 'react-native-svg';
import type { Object3DProps } from '@/assets/svg/icons3d/Object3D';
import { light } from '@/theme/tokens';

type Spec = Omit<Object3DProps, 'size'>;

const WHITE = '#FFFFFF';
const round = { strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/**
 * Perps Arena's 3D objects, built and lit like the rest of the set and merged into `Icon3D`. Each is the
 * thing its place is about: the prize and the round's clock.
 */
export const ARENA_ICONS = {
  // A downturned mouth and raised inner brows keep the expression clear at row size.
  sadFace: {
    shape: circle(12, 11.5, 10.2),
    tone: light.object3dGold,
    details: () => (
      <G>
        <G fill="none" stroke={light.object3dInk.base} {...round}>
          <Path d="M6.1 8.4Q8 8.3 9.3 6.8M14.7 6.8Q16 8.3 17.9 8.4" strokeWidth={1.45} />
          <Path d="M8.1 10.8v1.4M15.9 10.8v1.4" strokeWidth={2.35} />
          <Path d="M8.7 17.2Q12 13.4 15.3 17.2" strokeWidth={1.9} />
        </G>
        <Path d="M17.8 12.8Q19.8 15.1 19.5 16.3a1.8 1.8 0 0 1-3.5 0Q15.8 15.1 17.8 12.8Z"
          fill={light.object3dSky.base} />
        <Circle cx={17.3} cy={15.7} r={0.55} fill={light.textOnSolid} />
      </G>
    ),
  },
  // The live PnL's moods, the same gold head as `sadFace` with ink features, from a big win down to flat;
  // a big loss is `sadFace`. Big gain: happy closed eyes, a wide open grin with a white band of teeth and a
  // red tongue, and a white spark of joy at the upper right.
  moodThrilled: {
    shape: circle(12, 11.5, 10.2),
    tone: light.object3dGold,
    details: () => (
      <G>
        <Path d="M6.9 9.7Q8.4 7.5 9.9 9.7M14.1 9.7Q15.6 7.5 17.1 9.7" fill="none" stroke={light.object3dInk.base}
          strokeWidth={1.9} {...round} />
        <Path d="M6.8 12.6h10.4a5.2 5.2 0 0 1-10.4 0Z" fill={light.object3dInk.base} />
        <Rect fill={WHITE} height={1.3} rx={0.65} width={8.4} x={7.8} y={12.6} />
        <Path d="M9.7 16.5a2.3 1.25 0 0 1 4.6 0 2.3 1.25 0 0 1-4.6 0Z" fill={light.object3dRed.base} />
        <Path d={spark(19, 4.4, 3.6)} fill={WHITE} />
      </G>
    ),
  },
  // Up a little: round eyes and a soft smile.
  moodHappy: {
    shape: circle(12, 11.5, 10.2),
    tone: light.object3dGold,
    details: () => (
      <G fill="none" stroke={light.object3dInk.base} {...round}>
        <Path d="M8.4 9.2v1.7M15.6 9.2v1.7" strokeWidth={2.35} />
        <Path d="M8 13.9Q12 18.1 16 13.9" strokeWidth={1.9} />
      </G>
    ),
  },
  // Flat: round eyes and a level mouth.
  moodNeutral: {
    shape: circle(12, 11.5, 10.2),
    tone: light.object3dGold,
    details: () => (
      <G fill="none" stroke={light.object3dInk.base} {...round}>
        <Path d="M8.4 9.2v1.7M15.6 9.2v1.7" strokeWidth={2.35} />
        <Path d="M8.8 15.4h6.4" strokeWidth={1.9} />
      </G>
    ),
  },
  // Down a little: brows raised at their inner ends and a wavering mouth.
  moodWorried: {
    shape: circle(12, 11.5, 10.2),
    tone: light.object3dGold,
    details: () => (
      <G fill="none" stroke={light.object3dInk.base} {...round}>
        <Path d="M6.3 8.1Q8 8 9.4 6.9M14.6 6.9Q16 8 17.7 8.1" strokeWidth={1.45} />
        <Path d="M8.4 10v1.5M15.6 10v1.5" strokeWidth={2.35} />
        <Path d="M7.9 16.4Q8.92 15.2 9.95 16.4T12 16.4T14.05 16.4T16.1 16.4" strokeWidth={1.7} />
      </G>
    ),
  },
  // Live reactions on the PnL keys. Laughing (the leader): squeezed-shut eyes, a wide open laugh with a white
  // band of teeth and a red tongue, and a sky tear of joy springing from each eye's outer corner.
  laughFace: {
    shape: circle(12, 11.5, 10.2),
    tone: light.object3dGold,
    details: () => (
      <G>
        <Path d="M6.6 9.9Q8.3 7.4 10 9.3M14 9.3Q15.7 7.4 17.4 9.9" fill="none" stroke={light.object3dInk.base}
          strokeWidth={1.9} {...round} />
        <Path d="M6.6 12.4h10.8a5.4 5.4 0 0 1-10.8 0Z" fill={light.object3dInk.base} />
        <Rect fill={WHITE} height={1.3} rx={0.65} width={8.8} x={7.6} y={12.4} />
        <Path d="M9.6 16.5a2.4 1.3 0 0 1 4.8 0 2.4 1.3 0 0 1-4.8 0Z" fill={light.object3dRed.base} />
        <Path d={drop(4.4, 8.6)} fill={light.object3dSky.base} />
        <Path d={drop(19.6, 8.6)} fill={light.object3dSky.base} />
        <Circle cx={4.1} cy={11.2} fill={WHITE} r={0.5} />
        <Circle cx={19.3} cy={11.2} fill={WHITE} r={0.5} />
      </G>
    ),
  },
  // Crying (the side behind): brows raised at their inner ends, eyes shut tight and turned down, a wailing open
  // mouth, and a sky stream of tears running down each cheek.
  cryFace: {
    shape: circle(12, 11.5, 10.2),
    tone: light.object3dGold,
    details: () => (
      <G>
        <G fill="none" stroke={light.object3dInk.base} {...round}>
          <Path d="M6.2 7.6Q7.9 7.5 9.4 6.3M14.6 6.3Q16.1 7.5 17.8 7.6" strokeWidth={1.45} />
          <Path d="M6.8 9.4Q8.3 10.9 9.8 9.4M14.2 9.4Q15.7 10.9 17.2 9.4" strokeWidth={1.9} />
        </G>
        <Path d="M8.6 17.9a3.4 3.6 0 0 1 6.8 0Z" fill={light.object3dInk.base} />
        <Rect fill={light.object3dSky.base} height={7.4} rx={0.95} width={1.9} x={6.4} y={10.4} />
        <Rect fill={light.object3dSky.base} height={7.4} rx={0.95} width={1.9} x={15.7} y={10.4} />
        <Rect fill={WHITE} height={2.2} opacity={0.8} rx={0.4} width={0.8} x={6.8} y={11.2} />
        <Rect fill={WHITE} height={2.2} opacity={0.8} rx={0.4} width={0.8} x={16.1} y={11.2} />
      </G>
    ),
  },
  // The prize: a gold cup on a short stem and a rounded base, its two handles line-built and extruded with
  // it, a deeper rim band across the top and one white glint down the cup's upper left.
  trophy: {
    shape:
      'M6.6 3.4h10.8a1.4 1.4 0 0 1 1.4 1.4v3.4c0 3.6-2.6 6.3-5.6 6.7v2.3h2.4a1.6 1.6 0 0 1 1.6 1.6v.6' +
      'a1.6 1.6 0 0 1-1.6 1.6H8.4a1.6 1.6 0 0 1-1.6-1.6v-.6a1.6 1.6 0 0 1 1.6-1.6h2.4v-2.3' +
      'c-3-.4-5.6-3.1-5.6-6.7V4.8a1.4 1.4 0 0 1 1.4-1.4Z',
    tone: light.object3dGold,
    extruded: (paint: string) => (
      <Path
        d="M5.4 6H4.4a1.6 1.6 0 0 0-1.6 1.6c0 1.9 1.4 3.4 3.2 3.6M18.6 6h1a1.6 1.6 0 0 1 1.6 1.6c0 1.9-1.4 3.4-3.2 3.6"
        fill="none"
        stroke={paint}
        strokeWidth={2.2}
        {...round}
      />
    ),
    details: () => (
      <G>
        <Rect fill={light.object3dGold.deep} height={1.6} opacity={0.35} rx={0.8} width={11.2} x={6.4} y={4} />
        <Path d="M8.2 7v1.2c0 1.5.6 2.8 1.7 3.6" fill="none" opacity={0.9} stroke={WHITE} strokeWidth={1.5} {...round} />
      </G>
    ),
  },
  // The round's clock: a sky stopwatch, its crown on top and a side button, ten seconds' worth of the dial
  // shaded pale behind a white hand, and a white hub.
  stopwatch: {
    shape:
      'M12 5.6a7.8 7.8 0 1 1 0 15.6 7.8 7.8 0 0 1 0-15.6Z' +
      'M11.4 2.4h1.2a1 1 0 0 1 1 1v1.6a1 1 0 0 1-1 1h-1.2a1 1 0 0 1-1-1V3.4a1 1 0 0 1 1-1Z' +
      'M18.4 5.3a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6Z',
    tone: light.object3dSky,
    details: () => (
      <G>
        <Path d="M12 13.4V7.9A5.5 5.5 0 0 1 15.54 9.19Z" fill={WHITE} opacity={0.35} />
        <Path d="M12 13.4 14.96 9.88" fill="none" stroke={WHITE} strokeWidth={2} {...round} />
        <Circle cx={12} cy={13.4} fill={WHITE} r={1.4} />
      </G>
    ),
  },
  // The stake: one shiny gold coin, a white inner rim and a bar struck in its face, and a white spark of
  // shine on its upper right.
  coin: {
    shape: circle(12, 12, 9.4),
    tone: light.object3dGold,
    details: () => (
      <G>
        <Circle cx={12} cy={12} fill="none" opacity={0.6} r={6.2} stroke={WHITE} strokeWidth={1.5} />
        <Rect fill={WHITE} height={6} opacity={0.95} rx={1.1} width={2.2} x={10.9} y={9} />
        <Path d={spark(17.4, 5.4, 3.6)} fill={WHITE} />
      </G>
    ),
  },
  // The prize: two shiny gold coins, one up and behind the other, the front coin's edge in the deep gold so
  // the two read apart, each with its rim and bar, and the spark on the coin behind. Double the stake.
  coinPair: {
    shape: circle(15, 9, 6.6) + circle(9.6, 14, 7.4),
    tone: light.object3dGold,
    details: () => (
      <G>
        <Circle cx={15} cy={9} fill="none" opacity={0.55} r={4.2} stroke={WHITE} strokeWidth={1.2} />
        <Circle cx={9.6} cy={14} fill="none" opacity={0.7} r={7.4} stroke={light.object3dGold.deep} strokeWidth={1.2} />
        <Circle cx={9.6} cy={14} fill="none" opacity={0.6} r={4.8} stroke={WHITE} strokeWidth={1.4} />
        <Rect fill={WHITE} height={4.6} opacity={0.95} rx={0.9} width={1.8} x={8.7} y={11.7} />
        <Path d={spark(19.2, 4.4, 3.2)} fill={WHITE} />
      </G>
    ),
  },
  // A battle, the arcade poster's mark: two silver swords crossed, points up and hilts down. Each blade is a
  // filled, pointed silver body (lit and extruded), with a gold crossguard, a dark grip and a gold pommel
  // drawn over it, and a white edge glint along its upper side.
  swords: {
    shape:
      'M3.4 3.4 6 3.8 15 12.8 12.8 15 3.8 6Z' +
      'M20.6 3.4 18 3.8 9 12.8 11.2 15 20.2 6Z',
    tone: light.object3dWhite,
    details: () => (
      <G>
        <G fill="none" strokeWidth={2.4} {...round}>
          <Path d="M12.2 17.6 17.6 12.2M11.8 17.6 6.4 12.2" stroke={light.object3dGold.base} />
          <Path d="M16.2 16.2 18.8 18.8M7.8 16.2 5.2 18.8" stroke={light.object3dInk.light} />
        </G>
        <G fill={light.object3dGold.base}>
          <Circle cx={19.8} cy={19.8} r={1.6} />
          <Circle cx={4.2} cy={19.8} r={1.6} />
        </G>
        <Path d="M5.2 4.8 12.6 12.2M18.8 4.8 11.4 12.2" fill="none" opacity={0.85} stroke={WHITE} strokeWidth={0.8} {...round} />
      </G>
    ),
  },
  // The win: a gold medal on a two-tailed ribbon, the ribbon's face in violet, a white star struck on the disc.
  medal: {
    shape: 'M7.6 2.8h3.2l2.2 5.4-2.8 1.6ZM16.4 2.8h-3.2L11 8.2l2.8 1.6Z' + circle(12, 15.2, 6.4),
    tone: light.object3dGold,
    details: () => (
      <G>
        <Path d="M8.2 3.4h2.2l1.7 4.2-1.6.9ZM15.8 3.4h-2.2l-1.7 4.2 1.6.9Z" fill={light.object3dViolet.base} />
        <Circle cx={12} cy={15.2} fill="none" opacity={0.6} r={4.3} stroke={WHITE} strokeWidth={1.3} />
        <Path d={spark(12, 15.2, 4.6)} fill={WHITE} />
      </G>
    ),
  },
} satisfies Record<string, Spec>;

/** A tear drop hanging from its tip at (x, y): a point curving out into a round foot 3.3 below. */
function drop(x: number, y: number): string {
  return `M${x} ${y}Q${x + 1.9} ${y + 2.2} ${x + 1.65} ${y + 3.3}a1.7 1.7 0 0 1-3.3 0Q${x - 1.9} ${y + 2.2} ${x} ${y}Z`;
}
/** A disc as a path (two arcs), so discs can be joined into one silhouette. */
function circle(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
}

/** A four-point spark of shine centred on (x, y), its sides curved in. */
function spark(x: number, y: number, size: number): string {
  const s = size / 2;
  return `M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`;
}
