import type { ReactNode } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

/**
 * Line icons for interface chrome and for labels on solid colour surfaces (perpal-icons, "Line
 * icons"): one colour, a 1.8 stroke on a 24 grid, round caps and joins, optically centred.
 */
type LineIconProps = { readonly color: string; readonly size?: number | undefined };

function LineIcon({ children, size = 22 }: { readonly children: ReactNode; readonly size?: number | undefined }) {
  return (
    <Svg fill="none" height={size} viewBox="0 0 24 24" width={size}>
      {children}
    </Svg>
  );
}

const stroke = (color: string) =>
  ({ stroke: color, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }) as const;

/** Energy bolt: progress. */
export function BoltLineIcon({ color, size }: LineIconProps) {
  return (
    <LineIcon size={size}>
      <Path d="M13.2 2.9 5 13.4h6.4l-.9 7.7 8.5-10.6h-6.5l.7-7.6Z" {...stroke(color)} />
    </LineIcon>
  );
}

/** Rising trend with an arrowhead: trades. */
export function TrendLineIcon({ color, size }: LineIconProps) {
  return (
    <LineIcon size={size}>
      <Path d="M3.5 17.5 9 12l3.5 3.5L20 8" {...stroke(color)} />
      <Path d="M15 8h5v5" {...stroke(color)} />
    </LineIcon>
  );
}

/** Calendar: dates. */
export function CalendarLineIcon({ color, size }: LineIconProps) {
  return (
    <LineIcon size={size}>
      <Rect height={15.5} rx={3.2} width={16.5} x={3.75} y={5} {...stroke(color)} />
      <Path d="M3.75 10h16.5M8 3v4M16 3v4" {...stroke(color)} />
    </LineIcon>
  );
}
