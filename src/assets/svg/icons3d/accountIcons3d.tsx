import { Circle, Defs, G, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import type { Object3DProps } from '@/assets/svg/icons3d/Object3D';
import { light } from '@/theme/tokens';

type Spec = Omit<Object3DProps, 'size'>;
const WHITE = '#FFFFFF';
const round = { strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/**
 * The app's own accounts as 3D objects, for anything that moves money between them (a transfer's route),
 * the edit pencil, the warning sign, the perp loop and the search magnifier: built and lit like the rest of the set in `Icon3D`, and merged into it there.
 */
export const ACCOUNT_ICONS = {
  // The Trading Account: a chunky rounded board in violet with three white candlesticks on it, the
  // middle one tallest, each a wick and a rounded body: where the trades are.
  tradingAccount: {
    shape: 'M6.2 3.4h11.6a3.2 3.2 0 0 1 3.2 3.2v10.8a3.2 3.2 0 0 1-3.2 3.2H6.2A3.2 3.2 0 0 1 3 17.4V6.6a3.2 3.2 0 0 1 3.2-3.2Z',
    tone: light.object3dViolet,
    details: () => (
      <G>
        <G fill="none" stroke={WHITE} strokeWidth={1.4} {...round}>
          <Path d="M8 8.6v8" opacity={0.85} />
          <Path d="M12 6.2v10.6" />
          <Path d="M16 9.4v6.4" opacity={0.85} />
        </G>
        <G fill={WHITE}>
          <Rect height={4.2} rx={0.9} width={2.6} x={6.7} y={10.4} />
          <Rect height={6} rx={0.9} width={2.6} x={10.7} y={8.2} />
          <Rect height={3.4} rx={0.9} width={2.6} x={14.7} y={11} />
        </G>
      </G>
    ),
  },
  // The main wallet: a chunky rounded wallet in orange, its flap folded over the right side with a white
  // clasp on it: the user's own money.
  wallet: {
    shape: 'M5.6 5.2h11.8a2.4 2.4 0 0 1 2.4 2.4v.8h.4a1.8 1.8 0 0 1 1.8 1.8v5.6a1.8 1.8 0 0 1-1.8 1.8h-.4v.8a2.4 2.4 0 0 1-2.4 2.4H5.6a3 3 0 0 1-3-3V8.2a3 3 0 0 1 3-3Z',
    tone: light.object3dOrange,
    facet: 'M14.2 9.2h7.8v6.8h-7.8a2.4 2.4 0 0 1-2.4-2.4v-2a2.4 2.4 0 0 1 2.4-2.4Z',
    details: () => (
      <G>
        <Path d="M5.2 7.8h11.2" fill="none" opacity={0.75} stroke={WHITE} strokeWidth={1.4} {...round} />
        <Rect fill={WHITE} height={3.2} rx={1.6} width={3.2} x={15} y={11} />
      </G>
    ),
  },
  // Wallet activity: a chunky sky-blue wallet with a white card tucked in behind its top edge and a deep
  // clasp tab on the right with a white stud: money coming in and going out of the wallet. Distinct from
  // the orange main-wallet object, which names the account rather than its activity.
  walletCards: {
    shape:
      'M7 3.6h9.6a1.6 1.6 0 0 1 1.6 1.6V9H5.4V5.2A1.6 1.6 0 0 1 7 3.6Z' +
      'M5.4 7.4h13.2a3 3 0 0 1 3 3v7.2a3 3 0 0 1-3 3H5.4a3 3 0 0 1-3-3v-7.2a3 3 0 0 1 3-3Z',
    tone: light.object3dSky,
    facet: 'M16 11.6h5.6v4.8H16a2.4 2.4 0 0 1 0-4.8Z',
    details: () => (
      <G>
        <Path d="M7 3.6h9.6a1.6 1.6 0 0 1 1.6 1.6v2.2H5.4V5.2A1.6 1.6 0 0 1 7 3.6Z" fill={WHITE} opacity={0.95} />
        <Path d="M7.4 5.5h6.4" fill="none" stroke={light.object3dSky.light} strokeWidth={1.2} {...round} />
        <Path d="M5.4 10.2h7.4" fill="none" opacity={0.7} stroke={WHITE} strokeWidth={1.4} {...round} />
        <Circle cx={17.6} cy={14} fill={WHITE} r={1.25} />
      </G>
    ),
  },
  // Gas: a chunky fuel pump in amber, its body on a wide foot, a white display window near the top, and
  // the hose curling off the right side down to its nozzle: the network fee a transaction burns.
  fuel: {
    shape:
      'M6.6 3h5A2.4 2.4 0 0 1 14 5.4V19.4H4.2V5.4A2.4 2.4 0 0 1 6.6 3Z' +
      'M3.3 18.8h11.6a1.3 1.3 0 0 1 0 2.6H3.3a1.3 1.3 0 0 1 0-2.6Z',
    tone: light.object3dAmber,
    extruded: (paint: string) => (
      <Path d="M14 8.4h1.6a1.6 1.6 0 0 1 1.6 1.6v5.8a1.5 1.5 0 0 0 3 0V8.6L18.2 6.2" fill="none" stroke={paint} strokeWidth={1.9} {...round} />
    ),
    details: () => (
      <G>
        <Rect fill={WHITE} height={4.2} opacity={0.92} rx={1.1} width={5.8} x={6.2} y={5.4} />
        <Path d="M7.4 12.6h3.4" fill="none" opacity={0.7} stroke={WHITE} strokeWidth={1.3} {...round} />
      </G>
    ),
  },
  // Edit: a chunky pencil on the diagonal in orange, a white band across it near the top and a deep
  // graphite point at the lower left: changing something already set.
  edit: {
    shape: 'M15.2 3.6Q16.4 2.4 17.6 3.6L20.4 6.4Q21.6 7.6 20.4 8.8L9.4 19.8L4.6 21Q3 21.4 3.4 19.8L4.6 15Z',
    tone: light.object3dOrange,
    details: () => (
      <G>
        <Path d="M13.4 5.6 18.4 10.6" fill="none" opacity={0.9} stroke={WHITE} strokeWidth={1.8} {...round} />
        <Path d="M4.9 16.3 3.9 20.1Q3.7 20.7 4.3 20.5L8.1 19.5Z" fill={light.balanceCardDeep} />
      </G>
    ),
  },
  // Warning: a chunky triangle in amber, every corner rounded in the path, a white stem and dot on it:
  // something to know before going ahead (an order that changes the trade already open).
  warning: {
    shape: 'M10.1 4.1a2.2 2.2 0 0 1 3.8 0l7.9 13.7a2.2 2.2 0 0 1-1.9 3.3H4.1a2.2 2.2 0 0 1-1.9-3.3Z',
    tone: light.object3dAmber,
    details: () => (
      <G fill={WHITE}>
        <Rect height={6.4} rx={1.3} width={2.6} x={10.7} y={8.2} />
        <Circle cx={12} cy={17.4} r={1.5} />
      </G>
    ),
  },
  // A perpetual: a chunky infinity loop in gold, line-built (3.4, round), extruded like the other
  // line-built objects. A perp never expires, so the mark is the loop that never ends.
  perp: {
    shape: 'M12 12C10 9.4 8.6 7.8 6.8 7.8a4.2 4.2 0 0 0 0 8.4c1.8 0 3.2-1.6 5.2-4.2s3.4-4.2 5.2-4.2a4.2 4.2 0 0 1 0 8.4c-1.8 0-3.2-1.6-5.2-4.2Z',
    strokeWidth: 3.4,
    tone: light.object3dGold,
  },
  // Search: a chunky magnifier in blue, matched to its sky glass, line-built like the other line objects: a round lens ring (3.4)
  // and a thicker handle down to the right (4.4), extruded with it. The lens is glass: a pale sky disc lit
  // from the upper left (white there, the book page's blue at its foot), a broad white arc of reflection
  // across its top left and a small sparkle low on the right, so it reads as glass, not a hole.
  search: {
    shape: 'M10.4 3.8a6.6 6.6 0 1 1 0 13.2 6.6 6.6 0 0 1 0-13.2Z',
    strokeWidth: 3.4,
    tone: light.object3dBlue,
    extruded: (paint: string) => (
      <Path d="M15.6 15.6 20.2 20.2" fill="none" stroke={paint} strokeWidth={4.4} {...round} />
    ),
    details: () => (
      <G>
        <Defs>
          <RadialGradient cx="0.32" cy="0.28" id="searchGlass" r="0.85">
            <Stop offset={0} stopColor={WHITE} stopOpacity={0.95} />
            <Stop offset={0.55} stopColor={light.object3dBookPage} stopOpacity={0.85} />
            <Stop offset={1} stopColor={light.object3dSky.light} stopOpacity={0.9} />
          </RadialGradient>
        </Defs>
        <Circle cx={10.4} cy={10.4} fill="url(#searchGlass)" r={4.95} />
        <Path d="M7.1 10.6a3.4 3.4 0 0 1 3.5-3.5" fill="none" opacity={0.95} stroke={WHITE} strokeWidth={1.5} {...round} />
        <Circle cx={12.7} cy={12.5} fill={WHITE} opacity={0.85} r={0.75} />
      </G>
    ),
  },
} satisfies Record<string, Spec>;
