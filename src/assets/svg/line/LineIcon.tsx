import Svg, { Path } from 'react-native-svg';

import { colors } from '@/theme/tokens';
import { dp } from '@/theme/density';

/**
 * The line family for interface chrome (`perpal-icons`): one colour, a 1.8 stroke on the 24 grid, round
 * caps and joins, about 2 units clear on every side, no fill. For small controls in dense views, such as
 * the action keys on a price alert's row. Add an icon by adding its paths here; never draw a one-off.
 */
const PATHS = {
  /** A pencil on a slant, its rounded end up and right, a band below the end: change what is set. */
  edit: ['M5 19l.9-3.6 9.7-9.7a1.9 1.9 0 0 1 2.7 2.7l-9.7 9.7L5 19Z', 'M13.6 7.7l2.7 2.7'],
  /** A bin: the lid and its handle, a tapered can, two lines down the front: remove. */
  delete: [
    'M4.5 7h15',
    'M9.5 7V5.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7',
    'M6.5 7l.8 11.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8L17.5 7',
    'M10.2 10.8v5.4M13.8 10.8v5.4',
  ],
  /** A bell: notifications on. */
  bell: ['M6.5 16.5v-5a5.5 5.5 0 0 1 11 0v5', 'M4.8 16.5h14.4', 'M10 19.5a2 2 0 0 0 4 0', 'M12 6V4.5'],
  /** The bell struck through: notifications off. */
  bellOff: ['M6.5 16.5v-5a5.5 5.5 0 0 1 11 0v5', 'M4.8 16.5h14.4', 'M10 19.5a2 2 0 0 0 4 0', 'M12 6V4.5', 'M4.5 4.5l15 15'],
  /** Two sliders with their knobs: settings. */
  settings: [
    'M4.5 8h9M17.5 8h2',
    'M17.5 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    'M4.5 16h2M10.5 16h9',
    'M10.5 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  ],
  /** Two rounded sheets, one over the other: copy. */
  copy: ['M9 8.5V6.5a2 2 0 0 1 2-2h6.5a2 2 0 0 1 2 2V13a2 2 0 0 1-2 2h-2', 'M4.5 11a2 2 0 0 1 2-2H13a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V11Z'],
  /** One tick: done, copied. */
  check: ['M5 12.6l4.4 4.4L19 7.4'],
  /** Two ticks, one behind the other: mark everything read. */
  readAll: ['M2.8 12.6l4.2 4.2 8.6-8.6', 'M12.2 16l.8.8 8.6-8.6'],
  /** A clipboard with its clip and two lines on the sheet: paste. */
  paste: [
    'M9 4.5h6a1 1 0 0 1 1 1V7H8V5.5a1 1 0 0 1 1-1Z',
    'M8 6H6.5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2H16',
    'M8.5 12h7M8.5 15.5h4.5',
  ],
  /** A stopwatch: its face, crown and one hand: time left. */
  timer: ['M12 21a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Z', 'M10 3h4M12 3v3', 'M12 13.5V10', 'M18.2 7.2l1.3-1.3'],
  /** An arc running clockwise round to its arrowhead: try again. */
  retry: ['M19 12a7 7 0 1 1-2.05-4.95', 'M17.8 4.4v3.5h-3.5'],
} as const;

export type LineIconName = keyof typeof PATHS;

const STROKE = 1.8;

export function LineIcon({ color = colors.textPrimary, name, size = dp(20) }: {
  readonly color?: string;
  readonly name: LineIconName;
  readonly size?: number;
}) {
  return (
    <Svg height={size} viewBox="0 0 24 24" width={size}>
      {PATHS[name].map((d) => (
        <Path d={d} fill="none" key={d} stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={STROKE} />
      ))}
    </Svg>
  );
}
