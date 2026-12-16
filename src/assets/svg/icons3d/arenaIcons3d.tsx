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
  // A battle: two silver swords crossed, line-built blades extruded with their guards and grips, gold pommels.
  swords: {
    shape: 'M5.6 5.6 15.4 15.4M18.4 5.6 8.6 15.4',
    strokeWidth: 3.2,
    tone: light.object3dWhite,
    extruded: (paint: string) => (
      <G fill="none" stroke={paint} {...round}>
        <Path d="M13.2 18.4l5.2-5.2M10.8 18.4 5.6 13.2" strokeWidth={2.6} />
        <Path d="M17.2 17.2l2.2 2.2M6.8 17.2 4.6 19.4" strokeWidth={2.8} />
      </G>
    ),
    details: () => (
      <G fill={light.object3dGold.base}>
        <Circle cx={20} cy={20} r={1.4} />
        <Circle cx={4} cy={20} r={1.4} />
      </G>
    ),
  },
  // A round's end: an orange finish flag waving from a rounded pole, three white checks on its cloth.
  flag: {
    shape:
      'M5.2 3a1.3 1.3 0 0 1 1.3 1.3V20a1.3 1.3 0 0 1-2.6 0V4.3A1.3 1.3 0 0 1 5.2 3Z' +
      'M7.6 4.6c2.6-1.4 4.6-.4 6.6.6s4 1.6 6-.2c.6-.5 1.4-.1 1.4.7v7.4c0 .4-.2.8-.5 1-2.3 1.8-4.4 1.1-6.6.1s-4.2-1.8-6.4-.6Z',
    tone: light.object3dOrange,
    details: () => (
      <G fill={WHITE} opacity={0.95}>
        <Rect height={2.6} rx={0.6} width={2.6} x={9.2} y={6.2} />
        <Rect height={2.6} rx={0.6} width={2.6} x={14.6} y={7.4} />
        <Rect height={2.6} rx={0.6} width={2.6} x={11.9} y={9.6} />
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

/** A disc as a path (two arcs), so discs can be joined into one silhouette. */
function circle(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
}

/** A four-point spark of shine centred on (x, y), its sides curved in. */
function spark(x: number, y: number, size: number): string {
  const s = size / 2;
  return `M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`;
}
