import Svg, { ClipPath, Defs, G, Path } from 'react-native-svg';
import { light } from '@/theme/tokens';

/** A calendar in the game-icon style (perpal-icons): dates and time. Sky blue. */
const BODY =
  'M3.2 9.6Q3.2 5.6 7.2 5.6L16.8 5.6Q20.8 5.6 20.8 9.6L20.8 17Q20.8 21 16.8 21L7.2 21Q3.2 21 3.2 17Z';
const BAND =
  'M3.2 8Q3.2 5.6 7.2 5.6L16.8 5.6Q20.8 5.6 20.8 8L20.8 8Q20.8 10.4 16.8 10.4L7.2 10.4Q3.2 10.4 3.2 8Z';
const TABS =
  'M6.8 4Q6.8 2.6 8.2 2.6L8.2 2.6Q9.6 2.6 9.6 4L9.6 6.8Q9.6 8.2 8.2 8.2L8.2 8.2Q6.8 8.2 6.8 6.8ZM14.4 4Q14.4 2.6 15.8 2.6L15.8 2.6Q17.2 2.6 17.2 4L17.2 6.8Q17.2 8.2 15.8 8.2L15.8 8.2Q14.4 8.2 14.4 6.8Z';

export function CalendarIcon({ size = 24, id = 'calendar' }: { readonly size?: number; readonly id?: string }) {
  const clip = `pc-icon-${id}`;
  return (
    <Svg height={size} viewBox="0 0 24 24" width={size}>
      <Defs>
        <ClipPath id={clip}>
          <Path d={BODY} />
        </ClipPath>
      </Defs>
      <Path d={BODY} fill={light.skyShade} />
      <G clipPath={`url(#${clip})`}>
        <Path d={BODY} fill={light.sky} transform="translate(-1 -1.2)" />
        <Path d={BAND} fill={light.skyShade} />
      </G>
      <Path d={TABS} fill={light.sky} />
      <Path d="M5.8 13.6V17" fill="none" stroke={light.skyLight} strokeLinecap="round" strokeWidth={1.6} />
    </Svg>
  );
}
