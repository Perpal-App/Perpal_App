import { useId } from 'react';
import Svg, { Defs, Ellipse, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { light } from '@/theme/tokens';
import { dp } from '@/theme/density';

const X =
  'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z';

/**
 * The X logo on its dark puffy plate, lit like the 3D objects: a lit face on a deeper side, a soft
 * gloss, a contact shadow. The plate fills the 24 grid and the mark takes 60% of it, so the logo is
 * never shrunk into a corner of its container.
 */
export function XTile3D({ size = dp(28) }: { readonly size?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const tone = light.object3dInk;
  return (
    <Svg height={size} viewBox="0 0 24 24" width={size}>
      <Defs>
        <LinearGradient id={`${uid}f`} x1="0" x2="0" y1="0" y2="1">
          <Stop offset={0} stopColor={tone.light} />
          <Stop offset={1} stopColor={tone.base} />
        </LinearGradient>
        <RadialGradient cx="0.4" cy="0.15" id={`${uid}h`} r="0.55">
          <Stop offset={0} stopColor="#FFFFFF" stopOpacity={0.22} />
          <Stop offset={1} stopColor="#FFFFFF" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient cx="0.5" cy="0.5" id={`${uid}s`} r="0.5">
          <Stop offset={0} stopColor="#000000" stopOpacity={0.18} />
          <Stop offset={1} stopColor="#000000" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse cx={12} cy={22.7} fill={`url(#${uid}s)`} rx={8.5} ry={1.2} />
      <Rect fill={tone.deep} height={19.4} rx={6.4} width={20} x={2} y={2.6} />
      <Rect fill={`url(#${uid}f)`} height={19} rx={6.2} width={20} x={2} y={1.4} />
      <Rect fill={`url(#${uid}h)`} height={19} rx={6.2} width={20} x={2} y={1.4} />
      <Path d={X} fill="#FFFFFF" transform="translate(4.8 4.3) scale(0.6)" />
    </Svg>
  );
}
