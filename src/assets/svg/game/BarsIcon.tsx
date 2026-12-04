import Svg, { ClipPath, Defs, G, Path } from 'react-native-svg';
import { light } from '@/theme/tokens';

/** Rising bars in the game-icon style (perpal-icons): trading activity. Mint. */
const SHAPE =
  'M3.2 14.6Q3.2 12.4 5.4 12.4L6 12.4Q8.2 12.4 8.2 14.6L8.2 18.6Q8.2 20.8 6 20.8L5.4 20.8Q3.2 20.8 3.2 18.6ZM9.6 9.8Q9.6 7.6 11.8 7.6L12.4 7.6Q14.6 7.6 14.6 9.8L14.6 18.6Q14.6 20.8 12.4 20.8L11.8 20.8Q9.6 20.8 9.6 18.6ZM16 5.4Q16 3.2 18.2 3.2L18.8 3.2Q21 3.2 21 5.4L21 18.6Q21 20.8 18.8 20.8L18.2 20.8Q16 20.8 16 18.6Z';

export function BarsIcon({ size = 24, id = 'bars' }: { readonly size?: number; readonly id?: string }) {
  const clip = `pc-icon-${id}`;
  return (
    <Svg height={size} viewBox="0 0 24 24" width={size}>
      <Defs>
        <ClipPath id={clip}>
          <Path d={SHAPE} />
        </ClipPath>
      </Defs>
      <Path d={SHAPE} fill={light.mintShade} />
      <G clipPath={`url(#${clip})`}>
        <Path d={SHAPE} fill={light.mint} transform="translate(-1 -1.2)" />
      </G>
      <Path d="M17.3 5.4V9.4" fill="none" stroke={light.mintLight} strokeLinecap="round" strokeWidth={1.6} />
    </Svg>
  );
}
