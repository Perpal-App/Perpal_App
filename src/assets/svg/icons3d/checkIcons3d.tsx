import { G, Path, Rect } from 'react-native-svg';

import type { Object3DProps } from '@/assets/svg/icons3d/Object3D';
import { light } from '@/theme/tokens';

type Spec = Omit<Object3DProps, 'size'>;
const WHITE = '#FFFFFF';
const round = { strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/**
 * A token's safety and market checks as 3D objects (the swap card's details), built and lit like the rest
 * of the set in `Icon3D` and merged into it there. Each is the thing the row is about.
 */
export const CHECK_ICONS = {
  // Pool liquidity: a chunky water drop in sky with a white glint low on its left: the money in the pool.
  pool: {
    shape: 'M12 2.8C9.2 6.6 5.6 10.6 5.6 14.4a6.4 6.4 0 0 0 12.8 0C18.4 10.6 14.8 6.6 12 2.8Z',
    tone: light.object3dSky,
    details: () => (
      <Path d="M8.7 14.4a3.3 3.3 0 0 0 2.4 3.2" fill="none" opacity={0.9} stroke={WHITE} strokeWidth={1.7} {...round} />
    ),
  },
  // Liquidity across pools: three chunky drops in sky, one large behind and two smaller in front, each
  // with a white glint low on its left: money pooled in more than one place.
  drops: {
    shape: 'M12 2.87C9.98 5.63 7.4 8.49 7.4 11.2a4.6 4.6 0 0 0 9.2 0C16.6 8.49 14.02 5.63 12 2.87ZM6.6 10.25C5.1 12.29 3.2 14.39 3.2 16.4a3.4 3.4 0 0 0 6.8 0C10 14.39 8.1 12.29 6.6 10.25ZM17.6 11.01C16.19 12.93 14.4 14.91 14.4 16.8a3.2 3.2 0 0 0 6.4 0C20.8 14.91 19.01 12.93 17.6 11.01Z',
    tone: light.object3dSky,
    details: () => (
      <G fill="none" {...round}>
        {/* The two front drops' edges in the deep sky, so they read as in front of the large one. */}
        <G opacity={0.55} stroke={light.object3dSky.deep} strokeWidth={0.9}>
          <Path d="M6.6 10.25C5.1 12.29 3.2 14.39 3.2 16.4a3.4 3.4 0 0 0 6.8 0C10 14.39 8.1 12.29 6.6 10.25Z" />
          <Path d="M17.6 11.01C16.19 12.93 14.4 14.91 14.4 16.8a3.2 3.2 0 0 0 6.4 0C20.8 14.91 19.01 12.93 17.6 11.01Z" />
        </G>
        <G opacity={0.9} stroke={WHITE} strokeWidth={1.4}>
        <Path d="M9.61 11.2a2.39 2.39 0 0 0 1.75 2.3" />
        <Path d="M4.83 16.4a1.77 1.77 0 0 0 1.29 1.7" />
        <Path d="M15.94 16.8a1.66 1.66 0 0 0 1.22 1.6" />
        </G>
      </G>
    ),
  },
  // Recent trades: three rounded bars rising left to right in blue, white caps on their tops: activity.
  activity: {
    shape: 'M5.4 12H7.000000000000001A1.8 1.8 0 0 1 8.8 13.8V19.2A1.8 1.8 0 0 1 7.000000000000001 21H5.4A1.8 1.8 0 0 1 3.6 19.2V13.8A1.8 1.8 0 0 1 5.4 12ZM11.200000000000001 7H12.799999999999999A1.8 1.8 0 0 1 14.6 8.8V19.2A1.8 1.8 0 0 1 12.799999999999999 21H11.200000000000001A1.8 1.8 0 0 1 9.4 19.2V8.8A1.8 1.8 0 0 1 11.200000000000001 7ZM17.0 3.4H18.599999999999998A1.8 1.8 0 0 1 20.4 5.2V19.2A1.8 1.8 0 0 1 18.599999999999998 21H17.0A1.8 1.8 0 0 1 15.2 19.2V5.2A1.8 1.8 0 0 1 17.0 3.4Z',
    tone: light.object3dBlue,
    details: () => (
      <G fill={WHITE} opacity={0.85}>
        <Rect height={1.6} rx={0.8} width={2.6} x={4.9} y={13.3} />
        <Rect height={1.6} rx={0.8} width={2.6} x={10.7} y={8.3} />
        <Rect height={1.6} rx={0.8} width={2.6} x={16.5} y={4.7} />
      </G>
    ),
  },
  // The top holders: a gold crown, three rounded points over a band, a white stripe across the band.
  crown: {
    shape: 'M4.4 8.6Q4.6 7.4 5.6 8.1L8.4 10.4 11 5.4Q12 3.8 13 5.4L15.6 10.4 18.4 8.1Q19.4 7.4 19.6 8.6L18.4 18.4Q18.2 20 16.6 20H7.4Q5.8 20 5.6 18.4Z',
    tone: light.object3dGold,
    details: () => <Rect fill={WHITE} height={1.7} opacity={0.9} rx={0.85} width={10} x={7} y={15.4} />,
  },
  // Mint authority: a violet shield with a white tick: the supply is locked when it is off.
  shield: {
    shape: 'M11.2 2.9Q12 2.6 12.8 2.9L18.4 5Q19.4 5.4 19.4 6.4V11C19.4 15.6 16.4 19.2 12.6 21Q12 21.3 11.4 21C7.6 19.2 4.6 15.6 4.6 11V6.4Q4.6 5.4 5.6 5Z',
    tone: light.object3dViolet,
    details: () => (
      <Path d="M8.7 11.9 11.1 14.3 15.5 9.7" fill="none" stroke={WHITE} strokeWidth={2.2} {...round} />
    ),
  },
  // Freeze authority: a chunky line-built snowflake in sky (2.8 strokes, round), extruded like the set.
  freeze: {
    shape: 'M12 3.4V20.6M4.6 7.7 19.4 16.3M4.6 16.3 19.4 7.7',
    strokeWidth: 2.8,
    tone: light.object3dSky,
    extruded: (paint: string) => (
      <Path d="M9.6 4.6 12 6.6 14.4 4.6M9.6 19.4 12 17.4 14.4 19.4" fill="none" stroke={paint} strokeWidth={2.2} {...round} />
    ),
  },
  // The next update: an hourglass in sky (time, as the calendar), two rounded caps over a waisted glass,
  // gold sand settling in the lower bulb with a little still in the upper and a thread between, a white
  // glint on the glass.
  hourglass: {
    shape: 'M6.2 2.6h11.6a1.4 1.4 0 0 1 0 2.8h-.6C17.2 8.6 15.4 10.6 13.4 12c2 1.4 3.8 3.4 3.8 6.6h.6a1.4 1.4 0 0 1 0 2.8H6.2a1.4 1.4 0 0 1 0-2.8h.6C6.8 15.4 8.6 13.4 10.6 12 8.6 10.6 6.8 8.6 6.8 5.4h-.6a1.4 1.4 0 0 1 0-2.8Z',
    tone: light.object3dSky,
    details: () => (
      <G>
        <Path d="M9.4 7.6h5.2c-.5 1.4-1.4 2.4-2.6 3.1-1.2-.7-2.1-1.7-2.6-3.1Z" fill={light.object3dGold.base} />
        <Path d="M12 11.2V15.4" stroke={light.object3dGold.base} strokeWidth={0.9} {...round} />
        <Path d="M8.6 18.6c.5-1.9 1.8-3.1 3.4-3.6 1.6.5 2.9 1.7 3.4 3.6Z" fill={light.object3dGold.light} />
        <Path d="M8.2 6.4c.2 1.4.8 2.5 1.6 3.4" fill="none" opacity={0.85} stroke={WHITE} strokeWidth={1.2} {...round} />
      </G>
    ),
  },
} satisfies Record<string, Spec>;
