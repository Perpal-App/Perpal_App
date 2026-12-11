import Svg, { ClipPath, Defs, G, Path } from 'react-native-svg';
import { light } from '@/theme/tokens';
import { dp } from '@/theme/density';

/**
 * Energy bolt in Perpal's game-icon style (see .agents/skills/perpal-icons): one full, chunky
 * silhouette with geometrically rounded corners, a cel shade along the lower right, and one
 * highlight stroke at the top left. Flat colours from the palette; no outline, no gradient.
 */
const SHAPE =
  'M15.6 2.1Q14.6 1.6 13.1 3.21L5.1 11.79Q3.6 13.4 5.8 13.4L8.4 13.4Q10.6 13.4 10.08 15.54L8.92 20.26Q8.4 22.4 9.92 20.81L18.88 11.39Q20.4 9.8 18.2 9.8L15.6 9.8Q13.4 9.8 14.29 7.79L15.71 4.61Q16.6 2.6 15.6 2.1Z';

export function BoltIcon({ size = dp(18), id = 'bolt' }: { readonly size?: number; readonly id?: string }) {
  const clip = `pc-icon-${id}`;
  return (
    <Svg height={size} viewBox="0 0 24 24" width={size}>
      <Defs>
        <ClipPath id={clip}>
          <Path d={SHAPE} />
        </ClipPath>
      </Defs>
      <Path d={SHAPE} fill={light.goldShade} />
      <G clipPath={`url(#${clip})`}>
        <Path d={SHAPE} fill={light.gold} transform="translate(-1 -1.2)" />
      </G>
      <Path
        d="M13.6 4.6 7.6 11.2"
        fill="none"
        stroke={light.goldLight}
        strokeLinecap="round"
        strokeWidth={1.6}
      />
    </Svg>
  );
}
