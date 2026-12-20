import { Circle, G, Path, Rect } from 'react-native-svg';
import { Object3D, type Object3DProps } from '@/assets/svg/icons3d/Object3D';
import { XTile3D } from '@/assets/svg/icons3d/XTile3D';
import { NoMoney3D } from '@/assets/svg/icons3d/NoMoney3D';
import { ACCOUNT_ICONS } from '@/assets/svg/icons3d/accountIcons3d';
import { CHECK_ICONS } from '@/assets/svg/icons3d/checkIcons3d';
import { ARENA_ICONS } from '@/assets/svg/icons3d/arenaIcons3d';
import { light } from '@/theme/tokens';
import { dp } from '@/theme/density';

type Spec = Omit<Object3DProps, 'size'>;

const WHITE = '#FFFFFF';
const round = { strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/**
 * The 3D icon set. Each is a recognisable object rather than a glyph on a plate, coloured by what it
 * means. Add an icon here, not as a one-off drawing.
 */
const ICONS = {
  mail: {
    shape: 'M5.7 5h12.6A3.2 3.2 0 0 1 21.5 8.2v7.6A3.2 3.2 0 0 1 18.3 19H5.7a3.2 3.2 0 0 1-3.2-3.2V8.2A3.2 3.2 0 0 1 5.7 5Z',
    tone: light.object3dBlue,
    details: () => (
      <Path d="M5 7.8 12 12.6l7-4.8" fill="none" opacity={0.9} stroke={WHITE} strokeWidth={1.9} {...round} />
    ),
  },
  signOut: {
    shape:
      'M9 10.2h5.2V7.4c0-.9 1.1-1.4 1.8-.7l5 4.6c.5.4.5 1.1 0 1.5l-5 4.6c-.7.6-1.8.2-1.8-.7v-2.8H9c-.9 0-1.6-.7-1.6-1.6v-.5c0-.9.7-1.6 1.6-1.6ZM4 6.5A2.5 2.5 0 0 1 6.5 4H10a1.3 1.3 0 0 1 0 2.6H6.6v10.8H10A1.3 1.3 0 0 1 10 20H6.5A2.5 2.5 0 0 1 4 17.5Z',
    tone: light.object3dRed,
  },
  info: {
    shape: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19Z',
    tone: light.object3dViolet,
    details: () => (
      <G fill={WHITE}>
        <Circle cx={12} cy={7.9} r={1.65} />
        <Rect height={7.2} rx={1.4} width={2.8} x={10.6} y={10.5} />
      </G>
    ),
  },
  retry: {
    shape: 'M18.6 13.2A6.8 6.8 0 1 1 16.4 7',
    strokeWidth: 3.4,
    tone: light.object3dOrange,
    extruded: (paint: string) => (
      <Path d="M17.4 3.6v4.4H13" fill="none" stroke={paint} strokeWidth={3.4} {...round} />
    ),
  },
  bolt: {
    shape:
      'M12.83 2.32Q14.6 1.6 13.83 3.4L12.31 7.77Q11.7 9.8 13.9 9.8H18.2Q20.4 9.8 19.03 11.53L10.77 21.94Q9.6 23.4 9.93 21.56L10.85 15.83Q11.2 13.4 8.8 13.4H5.8Q3.6 13.4 5.07 11.63L11.83 3.54Q12.4 2.8 12.83 2.32Z',
    tone: light.object3dGold,
  },
  bag: {
    shape:
      'M9.3 8.7C5.3 10.7 3.5 14 3.7 16.7 4 20.1 7.3 21.6 12 21.6s8-1.5 8.3-4.9c.2-2.7-1.6-6-5.6-8Z' +
      'M9.3 6.3h5.4v2.7H9.3Z' +
      'M8.9 6.7C7.3 5.3 7.6 2.9 9.5 2.9c1 0 1.6.8 2.5.8s1.5-.8 2.5-.8c1.9 0 2.2 2.4.6 3.8Z',
    tone: light.object3dGreen,
    details: () => (
      <G>
        <Rect fill={light.object3dGreen.deep} height={1.9} opacity={0.55} rx={0.95} width={6.8} x={8.6} y={6.2} />
        <G fill="none" stroke={WHITE} strokeWidth={1.7} {...round}>
          <Path d="M14 13.6c-.35-.85-1.1-1.3-2.1-1.3-1.3 0-2.1.7-2.1 1.6 0 2.3 4.5 1.2 4.5 3.5 0 1-.95 1.6-2.3 1.6-1.1 0-2-.5-2.35-1.4" />
          <Path d="M12 11v1.1M12 19.2v.9" />
        </G>
      </G>
    ),
  },
  // Receive is a QR code, as in Phantom, Coinbase, and Trust Wallet: the screen it opens shows one.
  receive: {
    shape: 'M6.4 2.8h11.2A3.6 3.6 0 0 1 21.2 6.4v11.2a3.6 3.6 0 0 1-3.6 3.6H6.4a3.6 3.6 0 0 1-3.6-3.6V6.4A3.6 3.6 0 0 1 6.4 2.8Z',
    tone: light.object3dGreen,
    details: () => (
      <G>
        {[5.2, 13.4].flatMap((x) => [5.2, 13.4].map((y) => [x, y] as const))
          .filter(([x, y]) => !(x === 13.4 && y === 13.4))
          .map(([x, y]) => (
            <G key={`${x}-${y}`}>
              <Rect fill="none" height={5.4} rx={1.5} stroke={WHITE} strokeWidth={1.5} width={5.4} x={x} y={y} />
              <Rect fill={WHITE} height={1.8} rx={0.5} width={1.8} x={x + 1.8} y={y + 1.8} />
            </G>
          ))}
        <G fill={WHITE}>
          <Rect height={2} rx={0.6} width={2} x={13.6} y={13.6} />
          <Rect height={2} rx={0.6} width={2} x={16.8} y={13.6} />
          <Rect height={2} rx={0.6} width={2} x={15.2} y={15.2} />
          <Rect height={2} rx={0.6} width={2} x={13.6} y={16.8} />
          <Rect height={2} rx={0.6} width={2} x={16.8} y={16.8} />
        </G>
      </G>
    ),
  },
  // Deposit is a chunky plus: adding funds. Green, like receive.
  deposit: {
    shape:
      'M9.2 5.8A2.8 2.8 0 0 1 14.8 5.8V8Q14.8 9.2 16 9.2H18.2A2.8 2.8 0 0 1 18.2 14.8H16Q14.8 14.8 14.8 16V18.2A2.8 2.8 0 0 1 9.2 18.2V16Q9.2 14.8 8 14.8H5.8A2.8 2.8 0 0 1 5.8 9.2H8Q9.2 9.2 9.2 8Z',
    tone: light.object3dGreen,
  },
  // Withdraw is a paper plane, the send mark wallets use for moving funds out to another address.
  // Symmetric about its flight axis; the lower wing is a deeper facet, which is the fold.
  withdraw: {
    shape: 'M19.08 4.67Q20.4 4.2 19.93 5.52L15.07 19.14Q14.6 20.46 14.2 19.12L12.4 13.07Q12.2 12.4 11.53 12.2L5.48 10.4Q4.14 10 5.46 9.53Z',
    tone: light.object3dOrange,
    facet: 'M19.41 5.19Q20.4 4.2 19.93 5.52L15.07 19.14Q14.6 20.46 14.2 19.12L12.4 13.07Q12.2 12.4 12.69 11.91Z',
  },
  swap: {
    shape: 'M5.4 11A6.6 6.6 0 0 1 16.9 7.1',
    strokeWidth: 3.4,
    tone: light.object3dViolet,
    extruded: (paint: string) => (
      <G fill="none" stroke={paint} strokeWidth={3.4} {...round}>
        <Path d="M17.4 3.4v4.2h-4.2M18.6 13A6.6 6.6 0 0 1 7.1 16.9M6.6 20.6v-4.2h4.2" />
      </G>
    ),
  },
  // Tab bar: a house, the markets trend, a pie, a person.
  home: {
    shape: 'M10.15 4.33Q12 2.8 13.85 4.33L19.71 9.2Q21.4 10.6 21.4 12.8L21.4 16.4Q21.4 19.4 18.4 19.4L5.6 19.4Q2.6 19.4 2.6 16.4L2.6 12.8Q2.6 10.6 4.29 9.2Z',
    tone: light.object3dOrange,
    details: () => <Path d="M10 19.4v-4.4a2 2 0 0 1 4 0v4.4Z" fill={WHITE} />,
  },
  pie: {
    shape: 'M12 2.6a9.4 9.4 0 1 1 0 18.8 9.4 9.4 0 0 1 0-18.8Z',
    tone: light.object3dBlue,
    details: () => <Path d="M12 4.4V12h7.6A7.6 7.6 0 0 0 12 4.4Z" fill={WHITE} opacity={0.92} />,
  },
  person: {
    shape: 'M12 2.6a4.6 4.6 0 1 1 0 9.2 4.6 4.6 0 0 1 0-9.2ZM4 19.2c0-3.6 3.4-6 8-6s8 2.4 8 6c0 .9-.7 1.6-1.6 1.6H5.6c-.9 0-1.6-.7-1.6-1.6Z',
    tone: light.object3dViolet,
  },
  trend: {
    shape: 'M3.8 17.2 9.2 11.8l3.4 3.4 6.6-6.6',
    strokeWidth: 3.4,
    tone: light.object3dGreen,
    extruded: (paint: string) => (
      <Path d="M14.3 7.6h5.2v5.2" fill="none" stroke={paint} strokeWidth={3.4} {...round} />
    ),
  },
  // A falling market: the trend line mirrored, in red, its head pointing down and right. Down data
  // never uses the green rising trend.
  trendDown: {
    shape: 'M3.8 6.8 9.2 12.2l3.4-3.4 6.6 6.6',
    strokeWidth: 3.4,
    tone: light.object3dRed,
    extruded: (paint: string) => (
      <Path d="M14.3 16.4h5.2v-5.2" fill="none" stroke={paint} strokeWidth={3.4} {...round} />
    ),
  },
  // Transfer between the app's own accounts: two flat arrows, one over the other, the top pointing right
  // and the bottom pointing left, line-built like the trend so they extrude the same way, in sky. Never
  // the swap's circling arrows: nothing is exchanged, it only moves.
  // The two arrows sit 11 apart with heads 2.8 deep, so a clear gap stays between them after the side
  // drops: they read as two moves, never one shape.
  transfer: {
    shape: 'M4.6 6.2h13.6M19.4 17.4H5.8',
    strokeWidth: 2.8,
    tone: light.object3dSky,
    extruded: (paint: string) => (
      <Path d="M15.4 3.4 18.2 6.2l-2.8 2.8M8.6 14.6 5.8 17.4l2.8 2.8" fill="none" stroke={paint} strokeWidth={2.8} {...round} />
    ),
  },
  // Portfolio analysis: a white pie with one slice pulled out, in a paler step, so it reads as a chart
  // that splits the balance and holds on the graphite balance card (the tab's own pie stays blue).
  analysis: {
    shape: 'M10.6 4.2v8.6h8.6a8.6 8.6 0 1 1-8.6-8.6Z',
    tone: light.object3dWhite,
    details: () => (
      <Path d="M13 2.6a8.4 8.4 0 0 1 8.4 8.4H13Z" fill={light.object3dWhite.deep} />
    ),
  },
  // Take profit / stop loss: a bullseye, the trade's targets. A red board with a white ring and a white
  // bull, and a short blue dart with gold flights struck in its centre from the upper right.
  bullseye: {
    shape: 'M11 3.2a8.6 8.6 0 1 1 0 17.2 8.6 8.6 0 0 1 0-17.2Z',
    tone: light.object3dRed,
    details: () => (
      <G>
        <Circle cx={11} cy={11.8} fill="none" r={5.2} stroke={WHITE} strokeWidth={1.9} />
        <Circle cx={11} cy={11.8} fill={WHITE} r={1.9} />
        <Path d="M11.4 11.4 18.6 4.2" fill="none" stroke={light.object3dBlue.deep} strokeWidth={2.2} {...round} />
        <Path d="M17.2 3.2l1.6 1.6 1.9-.4-.4 1.9 1.6 1.6-3.4.3Z" fill={light.object3dGold.base} />
      </G>
    ),
  },
  // A position's size: the same stack of three rounded slabs as `coins`, with the same white rim marks,
  // in blue (an amount held, where gold is collateral).
  size: {
    shape:
      'M6 15.4h12a2.6 2.6 0 0 1 0 5.2H6a2.6 2.6 0 0 1 0-5.2Z' +
      'M6 9.7h12a2.6 2.6 0 0 1 0 5.2H6a2.6 2.6 0 0 1 0-5.2Z' +
      'M6 4h12a2.6 2.6 0 0 1 0 5.2H6A2.6 2.6 0 0 1 6 4Z',
    tone: light.object3dBlue,
    details: () => (
      <G fill="none" stroke={WHITE} strokeWidth={1.4} {...round}>
        <Path d="M7.4 6.6h9.2" opacity={0.9} />
        <Path d="M7.4 12.3h9.2" opacity={0.55} />
        <Path d="M7.4 18h9.2" opacity={0.55} />
      </G>
    ),
  },
  // A price: a chunky dollar sign, one S curve with the bar through it, line-built like the trend so it
  // extrudes the same way, in green.
  dollar: {
    shape: 'M16.6 7.4c-.9-1.5-2.6-2.4-4.7-2.4-2.8 0-4.7 1.5-4.7 3.5 0 5 9.7 2.7 9.7 7.5 0 2.1-2 3.6-5 3.6-2.2 0-4.1-.9-5-2.6',
    strokeWidth: 3.4,
    tone: light.object3dGreen,
    extruded: (paint: string) => (
      <Path d="M12 2.6v18.8" fill="none" stroke={paint} strokeWidth={3.4} {...round} />
    ),
  },
  // A trade's direction on its result: a chunky solid arrow, a wide rounded head on a short thick shaft,
  // pointing up and to the right in green while it pumps (`pump`) and down and to the right in red while
  // it dumps (`dump`). Filled rather than line-built, so it reads as one object at the result's size.
  pump: {
    shape:
      'M18.89 2.58Q21.02 2.58 21.02 4.71L21.02 14.55Q21.02 16.69 19.55 15.21L8.39 4.05Q6.91 2.58 9.05 2.58Z' +
      'M12 6.02L17.58 11.6L10.2 18.98Q8.55 20.62 6.91 18.98L4.62 16.69Q2.98 15.05 4.62 13.4Z',
    tone: light.object3dGreen,
  },
  dump: {
    shape:
      'M21.02 18.49Q21.02 20.62 18.89 20.62L9.05 20.62Q6.91 20.62 8.39 19.15L19.55 7.99Q21.02 6.51 21.02 8.65Z' +
      'M17.58 11.6L12 17.18L4.62 9.8Q2.98 8.15 4.62 6.51L6.91 4.22Q8.55 2.58 10.2 4.22Z',
    tone: light.object3dRed,
  },
  // The swap check. A quoted rate is a price tag (sky); the market's spot reference a dial with its
  // needle (violet); swapping back a U-turn (orange).
  tag: {
    shape:
      'M9.6 6h9A2.4 2.4 0 0 1 21 8.4v7.2A2.4 2.4 0 0 1 18.6 18h-9a2.4 2.4 0 0 1-1.8-.8L3.6 13.2a1.8 1.8 0 0 1 0-2.4L7.8 6.8A2.4 2.4 0 0 1 9.6 6Z',
    tone: light.object3dSky,
    details: () => (
      <G>
        <Circle cx={9.3} cy={12} fill={WHITE} r={1.6} />
        <Path d="M13.4 10.2h4.2M13.4 13.8h2.8" fill="none" stroke={WHITE} strokeWidth={1.8} {...round} />
      </G>
    ),
  },
  gauge: {
    shape: 'M3 15.6a9 9 0 0 1 18 0v.5a1.9 1.9 0 0 1-1.9 1.9H4.9A1.9 1.9 0 0 1 3 16.1Z',
    tone: light.object3dViolet,
    details: () => (
      <G>
        <Path d="M6.4 13.4h.1M8.3 10.2h.1M12 8.9h.1M15.7 10.2h.1M17.6 13.4h.1" fill="none" stroke={WHITE} strokeWidth={1.8} {...round} />
        <Path d="M12 15.6 15.2 11" fill="none" stroke={WHITE} strokeWidth={2} {...round} />
        <Circle cx={12} cy={15.6} fill={WHITE} r={1.7} />
      </G>
    ),
  },
  roundTrip: {
    shape: 'M15 17.2H9.6a4.8 4.8 0 0 1 0-9.6h8.4',
    strokeWidth: 3.4,
    tone: light.object3dOrange,
    extruded: (paint: string) => (
      <Path d="M15.4 4.4l3 3.2-3 3.2" fill="none" stroke={paint} strokeWidth={3.4} {...round} />
    ),
  },
  // Market filters: every market (a grid), up and down movers (arrows), and favourites (a star).
  grid: {
    shape: 'M5.4 3.2h3.2a2.2 2.2 0 0 1 2.2 2.2v3.2a2.2 2.2 0 0 1 -2.2 2.2h-3.2a2.2 2.2 0 0 1 -2.2 -2.2v-3.2a2.2 2.2 0 0 1 2.2 -2.2ZM15.4 3.2h3.2a2.2 2.2 0 0 1 2.2 2.2v3.2a2.2 2.2 0 0 1 -2.2 2.2h-3.2a2.2 2.2 0 0 1 -2.2 -2.2v-3.2a2.2 2.2 0 0 1 2.2 -2.2ZM5.4 13.2h3.2a2.2 2.2 0 0 1 2.2 2.2v3.2a2.2 2.2 0 0 1 -2.2 2.2h-3.2a2.2 2.2 0 0 1 -2.2 -2.2v-3.2a2.2 2.2 0 0 1 2.2 -2.2ZM15.4 13.2h3.2a2.2 2.2 0 0 1 2.2 2.2v3.2a2.2 2.2 0 0 1 -2.2 2.2h-3.2a2.2 2.2 0 0 1 -2.2 -2.2v-3.2a2.2 2.2 0 0 1 2.2 -2.2Z',
    tone: light.object3dViolet,
  },
  up: {
    shape: 'M12 19.5V5.5',
    strokeWidth: 3.4,
    tone: light.object3dGreen,
    extruded: (paint: string) => (
      <Path d="M6 11l6-6 6 6" fill="none" stroke={paint} strokeWidth={3.4} {...round} />
    ),
  },
  down: {
    shape: 'M12 4.5V18.5',
    strokeWidth: 3.4,
    tone: light.object3dRed,
    extruded: (paint: string) => (
      <Path d="M6 13l6 6 6-6" fill="none" stroke={paint} strokeWidth={3.4} {...round} />
    ),
  },
  star: {
    shape: 'M11.41 4.14Q12.00 2.80 12.59 4.14L14.38 8.15Q14.70 8.88 15.50 8.96L19.86 9.42Q21.32 9.57 20.23 10.55L16.97 13.49Q16.37 14.02 16.54 14.80L17.46 19.10Q17.76 20.53 16.49 19.80L12.69 17.60Q12.00 17.20 11.31 17.60L7.51 19.80Q6.24 20.53 6.54 19.10L7.46 14.80Q7.63 14.02 7.03 13.49L3.77 10.55Q2.68 9.57 4.14 9.42L8.50 8.96Q9.30 8.88 9.62 8.15Z',
    tone: light.object3dGold,
  },
  // Trending: a lit flame, built the way stylised fire is drawn (and as Fluent's 3D fire emoji reads):
  // a round base, one S-curved main tongue leaning a little right, a smaller tongue each side, and a
  // hot gold core nested low in the middle. Every tip is rounded in the path, so no part is a spike.
  fire: {
    shape:
      'M12 21.4C7.6 21.4 4.6 18.4 4.6 14.4C4.6 11.6 5.7 9.6 7 8.1Q7.8 7.3 8.1 8.3C8.4 9.6 9.1 10.4 10 10.7' +
      'C9.7 7.6 10.8 4.8 12.7 3Q13.6 2.3 13.9 3.3C14.5 5.6 15.7 7.4 16.3 9.5C16.8 8.9 17.3 8.5 17.9 8.2' +
      'Q18.8 7.9 18.9 8.9C19.2 10.6 19.4 12.4 19.4 14.4C19.4 18.4 16.4 21.4 12 21.4Z',
    tone: light.object3dOrange,
    details: () => (
      <G>
        <Path
          d="M12 20.2C9.6 20.2 8.2 18.6 8.2 16.6C8.2 14.7 9.5 13.3 10.7 11.9Q11.4 11.2 11.7 12C12.1 13.2 12.7 13.7 13.4 13.2Q14 12.8 14.4 13.5C15.3 14.5 15.8 15.5 15.8 16.6C15.8 18.6 14.4 20.2 12 20.2Z"
          fill={light.object3dGold.base}
        />
        <Path
          d="M12 19.2C10.6 19.2 9.8 18.3 9.8 17.1C9.8 16 10.6 15.2 11.3 14.4Q11.8 14 12 14.5C12.3 15.3 12.8 15.6 13.3 15.4Q13.7 15.3 13.9 15.7C14.1 16.2 14.2 16.6 14.2 17.1C14.2 18.3 13.4 19.2 12 19.2Z"
          fill={light.object3dGold.light}
        />
      </G>
    ),
  },
  // History: a clock, in the sky tone used for dates and time.
  clock: {
    shape: 'M12 2.6a9.4 9.4 0 1 1 0 18.8 9.4 9.4 0 0 1 0-18.8Z',
    tone: light.object3dSky,
    details: () => (
      <Path d="M12 6.8V12l3.6 2.4" fill="none" stroke={WHITE} strokeWidth={2.2} {...round} />
    ),
  },
  // The order book, on the open-book outline: one rounded frame whose tops arch down to the spine and
  // whose feet curve down to meet under it, filled in blue. The frame is the book's edge in the icon's
  // own blue (lit, with the usual side and shadow); the two pages inside are a pale step of the same
  // blue with a gap between them for the spine, so no border is ever darker than the icon. Every
  // corner is a curve in the path.
  book: {
    shape:
      'M5 4.2C7.8 4.2 10.3 4.9 12 6.3C13.7 4.9 16.2 4.2 19 4.2C20.4 4.2 21.5 5.3 21.5 6.7V16' +
      'C21.5 17.2 20.4 18.1 19.2 17.9C16.6 17.5 14.6 18.2 13.3 19.4C12.6 20.1 11.4 20.1 10.7 19.4' +
      'C9.4 18.2 7.4 17.5 4.8 17.9C3.6 18.1 2.5 17.2 2.5 16V6.7C2.5 5.3 3.6 4.2 5 4.2Z',
    tone: light.object3dBlue,
    details: () => (
      <G>
        <G fill={light.object3dBookPage}>
          <Path d="M5.6 5.9C7.9 5.9 9.7 6.5 11.15 7.6V17.6C9.7 16.6 7.7 16.1 5.2 16.3C4.7 16.35 4.2 15.95 4.2 15.4V7.3C4.2 6.5 4.8 5.9 5.6 5.9Z" />
          <Path d="M12.85 7.6C14.3 6.5 16.1 5.9 18.4 5.9C19.2 5.9 19.8 6.5 19.8 7.3V15.4C19.8 15.95 19.3 16.35 18.8 16.3C16.3 16.1 14.3 16.6 12.85 17.6Z" />
        </G>
        {/* The one highlight, upper left, along the left page's top. */}
        <Path d="M6 7.7C7.4 7.6 8.6 7.9 9.6 8.5" fill="none" opacity={0.9} stroke={WHITE} strokeWidth={1.4} {...round} />
      </G>
    ),
  },
  // Leverage: a multiplier dial, after the speedometer-with-×2 mark. A round orange dial with five white
  // ticks across its upper arc, a white needle swung to the right (more boost), and a white hub carrying
  // a chunky × in the dial's deep orange. The "×" stands for the multiple, legible at row size where a
  // written "×2" is not.
  leverage: {
    shape: 'M12 3.2a9.4 9.4 0 1 1 0 18.8 9.4 9.4 0 0 1 0-18.8Z',
    tone: light.object3dOrange,
    details: () => (
      <G>
        <Path d="M5.4 10.2L6.7 10.7M8.0 6.9L8.8 8.0M12.0 5.6L12.0 7.0M16.0 6.9L15.2 8.0M18.6 10.2L17.3 10.7" fill="none" opacity={0.9} stroke={WHITE} strokeWidth={1.6} {...round} />
        <Path d="M14.6 11.5 19 12.6l-4.4 1.1Z" fill={WHITE} stroke={WHITE} strokeWidth={0.8} {...round} />
        <Circle cx={12} cy={12.6} fill={WHITE} r={3.3} />
        <Path d="M10.75 11.35 13.25 13.85M13.25 11.35 10.75 13.85" fill="none" stroke={light.object3dOrange.deep} strokeWidth={1.4} {...round} />
      </G>
    ),
  },
  // Collateral: a squat stack of three coins, each a rounded slab, the top one with a white rim mark.
  coins: {
    shape:
      'M6 15.4h12a2.6 2.6 0 0 1 0 5.2H6a2.6 2.6 0 0 1 0-5.2Z' +
      'M6 9.7h12a2.6 2.6 0 0 1 0 5.2H6a2.6 2.6 0 0 1 0-5.2Z' +
      'M6 4h12a2.6 2.6 0 0 1 0 5.2H6A2.6 2.6 0 0 1 6 4Z',
    tone: light.object3dGold,
    details: () => (
      <G fill="none" stroke={WHITE} strokeWidth={1.4} {...round}>
        <Path d="M7.4 6.6h9.2" opacity={0.9} />
        <Path d="M7.4 12.3h9.2" opacity={0.55} />
        <Path d="M7.4 18h9.2" opacity={0.55} />
      </G>
    ),
  },
  // Notifications: a chunky amber bell (deep enough to hold on white and on its own chip's tint), the
  // dome flaring to a rounded rim, a round clapper under it.
  bell: {
    shape:
      'M12 2.6c.9 0 1.6.7 1.6 1.6v.5c2.9.7 4.9 3.3 4.9 6.3v3.4l1.6 2.1c.6.8 0 1.9-1 1.9H4.9c-1 0-1.6-1.1-1-1.9l1.6-2.1V11c0-3 2-5.6 4.9-6.3v-.5c0-.9.7-1.6 1.6-1.6Z' +
      'M9.4 19.6h5.2a2.6 2.6 0 0 1-5.2 0Z',
    tone: light.object3dAmber,
    details: () => (
      <Path d="M8.2 10.6c.2-1.6 1.1-2.9 2.5-3.5" fill="none" opacity={0.85} stroke={WHITE} strokeWidth={1.6} {...round} />
    ),
  },
  // News: a folded sky newspaper, a white headline block and two text lines on its face.
  news: {
    shape: 'M5.6 4h10.8A2.6 2.6 0 0 1 19 6.6V9h.4A1.6 1.6 0 0 1 21 10.6v6.8a2.6 2.6 0 0 1-2.6 2.6H5.6A2.6 2.6 0 0 1 3 17.4V6.6A2.6 2.6 0 0 1 5.6 4Z',
    tone: light.object3dSky,
    details: () => (
      <G>
        <Rect fill={WHITE} height={2.4} opacity={0.95} rx={1.2} width={7} x={6} y={7} />
        <Path d="M6.2 13h9.4M6.2 16.2h6.4" fill="none" opacity={0.9} stroke={WHITE} strokeWidth={1.6} {...round} />
      </G>
    ),
  },
  calendar: {
    shape: 'M6.4 5h11.2A3.4 3.4 0 0 1 21 8.4v9.2a3.4 3.4 0 0 1-3.4 3.4H6.4A3.4 3.4 0 0 1 3 17.6V8.4A3.4 3.4 0 0 1 6.4 5Z',
    tone: light.object3dSky,
    details: () => (
      <G>
        <Path
          d="M6.4 5h11.2A3.4 3.4 0 0 1 21 8.4v1.2H3V8.4A3.4 3.4 0 0 1 6.4 5Z"
          fill={light.object3dSky.deep}
          opacity={0.45}
        />
        <G fill={WHITE}>
          <Rect height={5} rx={1.3} width={2.6} x={7} y={2.6} />
          <Rect height={5} rx={1.3} width={2.6} x={14.4} y={2.6} />
        </G>
        <G fill={WHITE} opacity={0.92}>
          <Rect height={2.6} rx={0.9} width={3} x={6.6} y={12} />
          <Rect height={2.6} rx={0.9} width={3} x={10.5} y={12} />
          <Rect height={2.6} rx={0.9} width={3} x={14.4} y={12} />
          <Rect height={2.6} rx={0.9} width={3} x={6.6} y={15.8} />
          <Rect height={2.6} rx={0.9} width={3} x={10.5} y={15.8} />
        </G>
      </G>
    ),
  },
} satisfies Record<string, Spec>;
/** The whole set: these, and the app's accounts (`accountIcons3d`), kept in their own file. */
const ALL = { ...ICONS, ...ACCOUNT_ICONS, ...CHECK_ICONS, ...ARENA_ICONS };
export type Icon3DName = keyof typeof ALL | 'x' | 'noMoney';

/**
 * A named 3D icon at its full size: no plate, no padding taken from the slot. The X mark is the one
 * exception: a brand logo, it keeps the dark rounded plate it is always shown on. Decorative; the
 * label beside it carries the meaning.
 */
export function Icon3D({ blur, grounded = false, name, size = dp(28) }: {
  readonly name: Icon3DName;
  readonly size?: number;
  /** Out of focus, in grid units: for an object far behind a scene (see `Object3D`). */
  readonly blur?: number;
  /** Seated in a key, with no contact shadow under it (see `Object3D`). */
  readonly grounded?: boolean;
}) {
  if (name === 'x') return <XTile3D size={size} />;
  // Three objects in one slot (the sign over the note), so it composes them rather than being one spec.
  if (name === 'noMoney') return <NoMoney3D grounded={grounded} size={size} />;
  return <Object3D {...ALL[name]} {...(blur === undefined ? null : { blur })} grounded={grounded} size={size} />;
}
