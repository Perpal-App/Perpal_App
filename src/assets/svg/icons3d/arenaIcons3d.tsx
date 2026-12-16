import { Circle, G, Path, Rect } from 'react-native-svg';
import type { Object3DProps } from '@/assets/svg/icons3d/Object3D';
import { light } from '@/theme/tokens';

type Spec = Omit<Object3DProps, 'size'>;

const WHITE = '#FFFFFF';
const round = { strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/**
 * Perps Arena's 3D objects, built and lit like the rest of the set and merged into `Icon3D`. Each is the
 * thing its place is about: the prize, the round's clock, and a private room's door.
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
  // The smallest prize: one gold coin, a white inner rim and a white bar struck in its face.
  coin: {
    shape: 'M12 2.6a9.4 9.4 0 1 1 0 18.8 9.4 9.4 0 0 1 0-18.8Z',
    tone: light.object3dGold,
    details: () => (
      <G>
        <Circle cx={12} cy={12} fill="none" opacity={0.55} r={6.4} stroke={WHITE} strokeWidth={1.6} />
        <Rect fill={WHITE} height={6.4} opacity={0.95} rx={1.2} width={2.4} x={10.8} y={8.8} />
      </G>
    ),
  },
  // The largest prize: an orange chest, a rounded lid over a deeper body, a gold band and lock with a
  // white keyhole on the seam.
  chest: {
    shape:
      'M6.4 3.6h11.2a3.4 3.4 0 0 1 3.4 3.4v3.2H3V7a3.4 3.4 0 0 1 3.4-3.4Z' +
      'M3 11.2h18v6.6a2.6 2.6 0 0 1-2.6 2.6H5.6A2.6 2.6 0 0 1 3 17.8Z',
    tone: light.object3dOrange,
    details: () => (
      <G>
        <Rect fill={light.object3dOrange.deep} height={1} opacity={0.4} width={18} x={3} y={10.2} />
        <Rect fill={light.object3dGold.base} height={5.6} rx={1.3} width={4.4} x={9.8} y={8.2} />
        <Circle cx={12} cy={10.4} fill={WHITE} r={0.9} />
        <Rect fill={WHITE} height={1.8} rx={0.4} width={0.8} x={11.6} y={10.6} />
        <Path d="M6.2 6.4c.4-.8 1.1-1.2 2-1.2" fill="none" opacity={0.85} stroke={WHITE} strokeWidth={1.4} {...round} />
      </G>
    ),
  },
  // A private room: a violet door with a rounded top, two recessed panels in its deep step, and a white knob.
  door: {
    shape: 'M7.6 3h8.8A2.6 2.6 0 0 1 19 5.6v13.2a1.6 1.6 0 0 1-1.6 1.6H6.6A1.6 1.6 0 0 1 5 18.8V5.6A2.6 2.6 0 0 1 7.6 3Z',
    tone: light.object3dViolet,
    details: () => (
      <G>
        <G fill={light.object3dViolet.deep} opacity={0.32}>
          <Rect height={5.4} rx={1.2} width={7} x={7.4} y={5.4} />
          <Rect height={5.6} rx={1.2} width={7} x={7.4} y={12.4} />
        </G>
        <Circle cx={16.6} cy={12.2} fill={WHITE} r={1.25} />
      </G>
    ),
  },
} satisfies Record<string, Spec>;
